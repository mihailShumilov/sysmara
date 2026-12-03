/**
 * @module diagnostics/rules/helpers
 *
 * Shared helpers for the diagnostic rules: diagnostic construction and name lookups.
 */

import type { Diagnostic, DiagnosticSeverity } from '../../types/index.js';

/**
 * Creates a {@link Diagnostic} object with the given properties, omitting
 * optional fields (`path`, `suggestion`) when they are not provided.
 *
 * @param code - The diagnostic code (e.g., `'AX101'`).
 * @param severity - The severity level of the diagnostic.
 * @param message - A human-readable description of the issue.
 * @param source - The specification section that produced this diagnostic (e.g., `'entities'`).
 * @param path - An optional dot-delimited path pinpointing the offending declaration.
 * @param suggestion - An optional recommended action to resolve the issue.
 * @returns A fully constructed {@link Diagnostic} object.
 */
export function diag(
  code: string,
  severity: DiagnosticSeverity,
  message: string,
  source: string,
  path?: string,
  suggestion?: string,
): Diagnostic {
  const d: Diagnostic = { code, severity, message, source };
  if (path !== undefined) d.path = path;
  if (suggestion !== undefined) d.suggestion = suggestion;
  return d;
}

/**
 * Extracts the `name` property from each item and returns them as a `Set`
 * for O(1) membership lookups.
 *
 * @param items - An array of objects that each have a `name` property.
 * @returns A `Set` containing all unique names from the input array.
 */
export function nameSet(items: { name: string }[]): Set<string> {
  return new Set(items.map((i) => i.name));
}
