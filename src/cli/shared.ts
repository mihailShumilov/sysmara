/**
 * @module cli/shared
 * Helpers shared by the CLI command handlers: loading specs (with each
 * command family's established failure output), printing JSON and
 * diagnostic lines, and writing files.
 *
 * The three spec loaders differ only in what they print when parsing fails;
 * those messages are part of the CLI contract, so each variant is kept and
 * named for its behaviour rather than merged behind a flag.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as process from 'node:process';
import { parseSpecDirectory } from '../spec/index.js';
import type { Diagnostic, SysmaraConfig, SystemSpecs } from '../types/index.js';
import { error } from './format.js';

/**
 * Creates a directory (and any missing parent directories) if it does not already exist.
 *
 * @param dirPath - Absolute path of the directory to create.
 */
export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

/**
 * Writes a UTF-8 text file, creating any missing parent directories first.
 *
 * @param filePath - Absolute path of the file to write.
 * @param content - String content to write to the file.
 */
export async function writeTextFile(filePath: string, content: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content, 'utf-8');
}

/** Prints `value` to stdout as pretty-printed (2-space) JSON — the `--json` output format. */
export function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

/** Formats a diagnostic as a plain `[SEVERITY] message` line. */
export function diagnosticLine(d: Pick<Diagnostic, 'severity' | 'message'>): string {
  return `[${d.severity.toUpperCase()}] ${d.message}`;
}

/** Prints each diagnostic as a `[SEVERITY] message` line on stdout, prefixed with `indent`. */
export function printDiagnosticLines(
  diagnostics: readonly Pick<Diagnostic, 'severity' | 'message'>[],
  indent = '  ',
): void {
  for (const d of diagnostics) {
    console.log(`${indent}${diagnosticLine(d)}`);
  }
}

/**
 * Parses the project's specs, or exits with code 1 after printing
 * `Failed to parse specs. Run "sysmara validate" for details.` to stderr.
 * Used by commands that defer parse details to `sysmara validate` (db, flow, start).
 */
export async function parseSpecsOrExit(cwd: string, config: SysmaraConfig): Promise<SystemSpecs> {
  const result = await parseSpecDirectory(path.resolve(cwd, config.specDir));
  if (!result.specs) {
    console.error(error('Failed to parse specs. Run "sysmara validate" for details.'));
    process.exit(1);
  }
  return result.specs;
}

/**
 * Parses the project's specs, or exits with code 1 after printing
 * `Failed to parse specs.` to stderr followed by the parse diagnostics on
 * stdout. Used by the read-only inspection commands (check, explain, impact).
 */
export async function parseSpecsOrExitListingDiagnostics(cwd: string, config: SysmaraConfig): Promise<SystemSpecs> {
  const result = await parseSpecDirectory(path.resolve(cwd, config.specDir));
  if (!result.specs) {
    console.error(error('Failed to parse specs.'));
    printDiagnosticLines(result.diagnostics);
    process.exit(1);
  }
  return result.specs;
}

/** Options for {@link parseSpecsEchoingDiagnostics}. */
export interface EchoingParseOptions {
  /** Indent for the echoed diagnostic lines (default two spaces). */
  indent?: string;
  /** Builds the `--json` failure payload (default `{ success: false, diagnostics }`). */
  failureJson?: (diagnostics: Diagnostic[]) => unknown;
}

/**
 * Parses the project's specs for a generating command (build, compile, graph).
 *
 * In text mode every parse diagnostic is echoed to stdout, even when parsing
 * succeeds. On failure it prints the `failureJson` payload in JSON mode, or
 * `Failed to parse specs. Fix the errors above and try again.` to stderr in
 * text mode, then exits with code 1.
 */
export async function parseSpecsEchoingDiagnostics(
  cwd: string,
  config: SysmaraConfig,
  jsonMode: boolean,
  options: EchoingParseOptions = {},
): Promise<SystemSpecs> {
  const { indent = '  ', failureJson = (diagnostics) => ({ success: false, diagnostics }) } = options;
  const result = await parseSpecDirectory(path.resolve(cwd, config.specDir));

  if (!jsonMode) printDiagnosticLines(result.diagnostics, indent);

  if (!result.specs) {
    if (jsonMode) {
      printJson(failureJson(result.diagnostics));
    } else {
      console.error(error('Failed to parse specs. Fix the errors above and try again.'));
    }
    process.exit(1);
  }
  return result.specs;
}
