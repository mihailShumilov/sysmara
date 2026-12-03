/**
 * @module runtime/config
 * Configuration loading and resolution for SysMARA projects.
 * Reads `sysmara.config.yaml`, merges it with sensible defaults, and validates
 * the result against {@link sysmaraConfigSchema}.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { SysmaraConfig } from '../types/index.js';
import { sysmaraConfigSchema } from '../spec/schemas.js';
import { specErrorMap, formatIssuePath } from '../spec/zod-messages.js';

/** Default configuration values applied when no config file or overrides are provided. */
const DEFAULT_CONFIG: SysmaraConfig = {
  name: 'sysmara-app',
  version: '0.0.0',
  specDir: './system',
  appDir: './app',
  frameworkDir: './.framework',
  generatedDir: './app/generated',
  port: 3000,
  host: '0.0.0.0',
  logLevel: 'info',
};

/** Top-level keys read from `sysmara.config.yaml`; anything else is ignored. */
const KNOWN_KEYS: ReadonlyArray<keyof SysmaraConfig> = [
  'name', 'version', 'specDir', 'appDir', 'frameworkDir',
  'generatedDir', 'port', 'host', 'logLevel', 'database',
];

/**
 * A single validation problem found in a config file.
 *
 * @property path - Dotted path of the offending key (e.g. `database.provider`), or `''` for the root.
 * @property message - Human-readable description of the problem.
 */
export interface ConfigIssue {
  path: string;
  message: string;
}

/**
 * Error raised when `sysmara.config.yaml` exists but cannot be read, parsed,
 * or does not satisfy the configuration schema.
 */
export class ConfigError extends Error {
  /** Absolute path of the offending config file. */
  public readonly filePath: string;
  /** Schema violations, if the failure was a validation error. */
  public readonly issues: ConfigIssue[];

  /**
   * @param filePath - Path of the config file that failed to load.
   * @param message - Human-readable description (should name the file).
   * @param options - Underlying `cause` and any schema issues.
   */
  constructor(
    filePath: string,
    message: string,
    options: { cause?: unknown; issues?: ConfigIssue[] } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ConfigError';
    this.filePath = filePath;
    this.issues = options.issues ?? [];
  }
}

/**
 * Merges the provided overrides with the default SysMARA configuration.
 *
 * @param overrides - Partial configuration values that take precedence over defaults.
 * @returns A complete {@link SysmaraConfig} with all fields populated.
 */
export function loadConfig(overrides?: Partial<SysmaraConfig>): SysmaraConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

/**
 * Narrows an unknown error to a Node.js system error carrying a `code`.
 *
 * @param err - The caught value.
 * @returns The error code, if present.
 */
function errorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const { code } = err;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Reads the config file, returning `null` when it does not exist.
 *
 * @param filePath - Path of the config file.
 * @returns The file content, or `null` on ENOENT.
 * @throws ConfigError for any other read failure (permissions, directory, ...).
 */
function readConfigFile(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return null;
    const reason = err instanceof Error ? err.message : String(err);
    throw new ConfigError(filePath, `Cannot read config file ${filePath}: ${reason}`, { cause: err });
  }
}

/**
 * Resolves a complete SysMARA configuration by reading a YAML config file,
 * merging its known keys over the defaults, and validating the result.
 *
 * A missing file (ENOENT) or an empty file yields the defaults. Unknown
 * top-level keys are ignored.
 *
 * @param configPath - Absolute path to `sysmara.config.yaml`. Defaults to `<cwd>/sysmara.config.yaml`.
 * @returns A fully populated, validated {@link SysmaraConfig}.
 * @throws ConfigError if the file is unreadable, is not valid YAML, is not a
 *   mapping, or fails schema validation (e.g. an unknown `database.provider`).
 */
export function resolveConfig(configPath?: string): SysmaraConfig {
  const filePath = configPath ?? path.join(process.cwd(), 'sysmara.config.yaml');

  const content = readConfigFile(filePath);
  if (content === null) {
    return loadConfig();
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ConfigError(filePath, `Invalid YAML in config file ${filePath}: ${reason}`, { cause: err });
  }

  if (parsed === null || parsed === undefined) {
    return loadConfig();
  }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError(filePath, `Invalid config file ${filePath}: expected a mapping of config keys`);
  }

  const fileValues: Record<string, unknown> = {};
  for (const key of KNOWN_KEYS) {
    if (key in parsed) {
      fileValues[key] = (parsed as Record<string, unknown>)[key];
    }
  }

  const result = sysmaraConfigSchema.safeParse({ ...DEFAULT_CONFIG, ...fileValues }, { error: specErrorMap });
  if (!result.success) {
    const issues: ConfigIssue[] = result.error.issues.map((issue) => ({
      path: formatIssuePath(issue.path),
      message: issue.message,
    }));
    const details = issues.map((i) => `  - ${i.path || '(root)'}: ${i.message}`).join('\n');
    throw new ConfigError(filePath, `Invalid config file ${filePath}:\n${details}`, {
      cause: result.error,
      issues,
    });
  }

  const config: SysmaraConfig = result.data;
  return config;
}
