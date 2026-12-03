/**
 * @module spec/parser
 *
 * Parses Sysmara specification files from YAML into validated TypeScript objects.
 * Supports loading specs from individual YAML files, directories of YAML files,
 * or single files containing arrays. Produces diagnostics for any parse or
 * validation errors encountered.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname, basename } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { ZodType } from 'zod';
import type { Diagnostic, SystemSpecs } from '../types/index.js';
import {
  entitiesFileSchema,
  capabilitiesFileSchema,
  policiesFileSchema,
  invariantsFileSchema,
  modulesFileSchema,
  flowsFileSchema,
  safeEditZonesFileSchema,
  glossaryFileSchema,
  entitySpecSchema,
  capabilitySpecSchema,
  policySpecSchema,
  invariantSpecSchema,
  moduleSpecSchema,
  flowSpecSchema,
  safeEditZoneSpecSchema,
  glossaryTermSchema,
} from './schemas.js';
import { specErrorMap, formatIssuePath } from './zod-messages.js';

/**
 * Reads a single YAML file from disk, parses it, and validates the result
 * against the provided Zod schema.
 *
 * @typeParam T - The expected parsed data type
 * @param filePath - Absolute path to the YAML file to parse
 * @param schema - Zod schema to validate the parsed data against
 * @returns An object containing the validated data (or null on failure) and any diagnostics
 *
 * @example
 * ```ts
 * const result = await parseSpecFile('/path/to/entities.yaml', entitiesFileSchema);
 * if (result.data) {
 *   console.log('Parsed entities:', result.data);
 * } else {
 *   console.error('Errors:', result.diagnostics);
 * }
 * ```
 */
export async function parseSpecFile<T>(
  filePath: string,
  schema: ZodType<T>,
): Promise<{ data: T | null; diagnostics: Diagnostic[] }> {
  const loaded = await readYamlFile(filePath);
  if (!loaded.ok) {
    return { data: null, diagnostics: loaded.diagnostics };
  }
  return validateParsed(loaded.parsed, filePath, schema);
}

/** Result of reading and YAML-parsing a spec file, before schema validation. */
type LoadedYaml =
  | { ok: true; parsed: unknown }
  | { ok: false; diagnostics: Diagnostic[] };

/**
 * Reads a YAML file and parses it. Returns `ok: false` with diagnostics when the
 * file cannot be read, is not valid YAML, or is empty.
 */
async function readYamlFile(filePath: string): Promise<LoadedYaml> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf-8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SPEC_FILE_READ_ERROR',
          severity: 'error',
          message: `Failed to read file: ${message}`,
          source: filePath,
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SPEC_YAML_PARSE_ERROR',
          severity: 'error',
          message: `Invalid YAML: ${message}`,
          source: filePath,
        },
      ],
    };
  }

  if (parsed === undefined || parsed === null) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SPEC_EMPTY_FILE',
          severity: 'warning',
          message: 'File is empty or contains no data',
          source: filePath,
        },
      ],
    };
  }

  return { ok: true, parsed };
}

/** Validates an already-parsed YAML value against a Zod schema. */
function validateParsed<T>(
  parsed: unknown,
  filePath: string,
  schema: ZodType<T>,
): { data: T | null; diagnostics: Diagnostic[] } {
  const result = schema.safeParse(parsed, { error: specErrorMap });
  if (!result.success) {
    const diagnostics: Diagnostic[] = [];
    for (const issue of result.error.issues) {
      diagnostics.push({
        code: 'SPEC_VALIDATION_ERROR',
        severity: 'error',
        message: issue.message,
        source: filePath,
        path: formatIssuePath(issue.path),
        suggestion: `Check the value at path "${formatIssuePath(issue.path)}"`,
      });
    }
    return { data: null, diagnostics };
  }
  return { data: result.data, diagnostics: [] };
}

/**
 * Check if a path is a YAML file.
 */
function isYamlFile(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return ext === '.yaml' || ext === '.yml';
}

/**
 * Load items from either a single YAML file or a directory of YAML files.
 * For a directory, each file is expected to contain a single item (object) or an array.
 * All results are merged into a single flat array.
 */
async function loadSpecItems<T>(
  specDir: string,
  specName: string,
  schema: ZodType<T[]>,
  itemSchema: ZodType<T>,
): Promise<{ data: T[]; diagnostics: Diagnostic[] }> {
  const diagnostics: Diagnostic[] = [];
  const items: T[] = [];

  // Possible wrapper keys (e.g. "entities", "safeEditZones" for "safe-edit-zones")
  const wrapperKeys = [specName, specName.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())];

  // Try single-file variants first
  for (const ext of ['.yaml', '.yml']) {
    const filePath = join(specDir, `${specName}${ext}`);
    try {
      const fileStat = await stat(filePath);
      if (fileStat.isFile()) {
        // Read and parse the file once, then try it directly as an array
        const loaded = await readYamlFile(filePath);
        const result = loaded.ok
          ? validateParsed(loaded.parsed, filePath, schema)
          : { data: null, diagnostics: loaded.diagnostics };
        if (result.data) {
          items.push(...result.data);
          return { data: items, diagnostics };
        }
        // If that fails, try unwrapping from a top-level key of the same parsed value
        const rawParsed = loaded.ok ? loaded.parsed : undefined;
        if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)) {
          const obj = rawParsed as Record<string, unknown>;
          for (const key of wrapperKeys) {
            if (key in obj && Array.isArray(obj[key])) {
              const unwrapped = schema.safeParse(obj[key], { error: specErrorMap });
              if (unwrapped.success) {
                items.push(...unwrapped.data);
                return { data: items, diagnostics };
              }
              // Report validation errors on the unwrapped data
              for (const issue of unwrapped.error.issues) {
                diagnostics.push({
                  code: 'SPEC_VALIDATION_ERROR',
                  severity: 'error',
                  message: issue.message,
                  source: filePath,
                  path: `${key}.${formatIssuePath(issue.path)}`,
                });
              }
              return { data: items, diagnostics };
            }
          }
        }
        // Neither worked — report original errors
        diagnostics.push(...result.diagnostics);
        return { data: items, diagnostics };
      }
    } catch {
      // File doesn't exist, continue
    }
  }

  // Try directory variant
  const dirPath = join(specDir, specName);
  try {
    const dirStat = await stat(dirPath);
    if (dirStat.isDirectory()) {
      const entries = await readdir(dirPath);
      for (const entry of entries.sort()) {
        const entryPath = join(dirPath, entry);
        const entryStat = await stat(entryPath);
        if (!entryStat.isFile() || !isYamlFile(entry)) {
          continue;
        }

        // Each file in a directory can be a single item or an array
        let raw: string;
        try {
          raw = await readFile(entryPath, 'utf-8');
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          diagnostics.push({
            code: 'SPEC_FILE_READ_ERROR',
            severity: 'error',
            message: `Failed to read file: ${message}`,
            source: entryPath,
          });
          continue;
        }

        let parsed: unknown;
        try {
          parsed = parseYaml(raw);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          diagnostics.push({
            code: 'SPEC_YAML_PARSE_ERROR',
            severity: 'error',
            message: `Invalid YAML: ${message}`,
            source: entryPath,
          });
          continue;
        }

        if (parsed === undefined || parsed === null) {
          diagnostics.push({
            code: 'SPEC_EMPTY_FILE',
            severity: 'warning',
            message: `File ${basename(entry)} is empty`,
            source: entryPath,
          });
          continue;
        }

        if (Array.isArray(parsed)) {
          const arrayResult = schema.safeParse(parsed, { error: specErrorMap });
          if (arrayResult.success) {
            items.push(...arrayResult.data);
          } else {
            for (const issue of arrayResult.error.issues) {
              diagnostics.push({
                code: 'SPEC_VALIDATION_ERROR',
                severity: 'error',
                message: issue.message,
                source: entryPath,
                path: formatIssuePath(issue.path),
              });
            }
          }
        } else {
          const singleResult = itemSchema.safeParse(parsed, { error: specErrorMap });
          if (singleResult.success) {
            items.push(singleResult.data);
          } else {
            for (const issue of singleResult.error.issues) {
              diagnostics.push({
                code: 'SPEC_VALIDATION_ERROR',
                severity: 'error',
                message: issue.message,
                source: entryPath,
                path: formatIssuePath(issue.path),
              });
            }
          }
        }
      }
      return { data: items, diagnostics };
    }
  } catch {
    // Directory doesn't exist, continue
  }

  // Neither file nor directory found — that's okay, return empty
  return { data: items, diagnostics };
}

/**
 * Parses an entire spec directory, loading all spec types (entities, capabilities,
 * policies, invariants, modules, flows, safe-edit-zones, glossary) from YAML files.
 *
 * Each spec type can be provided as a single YAML file (e.g., `entities.yaml`)
 * or as a directory of individual YAML files (e.g., `entities/user.yaml`).
 *
 * @param specDir - Absolute path to the root spec directory
 * @returns An object containing the assembled {@link SystemSpecs} (or null if errors occurred) and all diagnostics
 *
 * @example
 * ```ts
 * const { specs, diagnostics } = await parseSpecDirectory('/project/specs');
 * if (specs) {
 *   console.log(`Loaded ${specs.entities.length} entities`);
 * }
 * ```
 */
export async function parseSpecDirectory(
  specDir: string,
): Promise<{ specs: SystemSpecs | null; diagnostics: Diagnostic[] }> {
  const diagnostics: Diagnostic[] = [];

  // Verify the spec directory exists
  try {
    const dirStat = await stat(specDir);
    if (!dirStat.isDirectory()) {
      diagnostics.push({
        code: 'SPEC_DIR_NOT_DIRECTORY',
        severity: 'error',
        message: `Path is not a directory: ${specDir}`,
        source: specDir,
      });
      return { specs: null, diagnostics };
    }
  } catch {
    diagnostics.push({
      code: 'SPEC_DIR_NOT_FOUND',
      severity: 'error',
      message: `Spec directory not found: ${specDir}`,
      source: specDir,
    });
    return { specs: null, diagnostics };
  }

  const [entities, capabilities, policies, invariants, modules, flows, safeEditZones, glossary] =
    await Promise.all([
      loadSpecItems(specDir, 'entities', entitiesFileSchema, entitySpecSchema),
      loadSpecItems(specDir, 'capabilities', capabilitiesFileSchema, capabilitySpecSchema),
      loadSpecItems(specDir, 'policies', policiesFileSchema, policySpecSchema),
      loadSpecItems(specDir, 'invariants', invariantsFileSchema, invariantSpecSchema),
      loadSpecItems(specDir, 'modules', modulesFileSchema, moduleSpecSchema),
      loadSpecItems(specDir, 'flows', flowsFileSchema, flowSpecSchema),
      loadSpecItems(specDir, 'safe-edit-zones', safeEditZonesFileSchema, safeEditZoneSpecSchema),
      loadSpecItems(specDir, 'glossary', glossaryFileSchema, glossaryTermSchema),
    ]);

  diagnostics.push(
    ...entities.diagnostics,
    ...capabilities.diagnostics,
    ...policies.diagnostics,
    ...invariants.diagnostics,
    ...modules.diagnostics,
    ...flows.diagnostics,
    ...safeEditZones.diagnostics,
    ...glossary.diagnostics,
  );

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  if (hasErrors) {
    return { specs: null, diagnostics };
  }

  const specs: SystemSpecs = {
    entities: entities.data,
    capabilities: capabilities.data,
    policies: policies.data,
    invariants: invariants.data,
    modules: modules.data,
    flows: flows.data,
    safeEditZones: safeEditZones.data,
    glossary: glossary.data,
  };

  return { specs, diagnostics };
}
