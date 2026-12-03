/**
 * @module shared/is-record
 * Type guard for plain JSON-like objects.
 */

/**
 * Whether a value is a non-null, non-array object (a record of named values).
 *
 * @param value - Any value.
 * @returns `true` for objects other than `null` and arrays.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
