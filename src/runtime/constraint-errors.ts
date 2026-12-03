/**
 * @module runtime/constraint-errors
 * Driver-agnostic mapping of database constraint violations to HTTP errors.
 * SQLite (better-sqlite3), PostgreSQL (pg) and MySQL (mysql2) all report the
 * violated constraint in the error's string `code`; NOT NULL, CHECK and invalid
 * values (wrong type, too long, out of range) become 400 VALIDATION_ERROR,
 * UNIQUE / PRIMARY KEY and FOREIGN KEY become 409 CONFLICT.
 * The database message itself is never echoed (it can reveal schema details);
 * only the constraint kind and, when the driver reports it, the field name.
 */

import { ConflictError, ValidationError } from './errors.js';
import type { SysmaraError } from './errors.js';

/** The kinds of constraint violation the runtime maps to a client error. */
export type ConstraintKind = 'not_null' | 'check' | 'unique' | 'foreign_key' | 'invalid_value';

/** Driver error codes → constraint kind (SQLite extended codes, PostgreSQL SQLSTATE, MySQL codes). */
const CONSTRAINT_CODES: Readonly<Record<string, ConstraintKind>> = {
  // SQLite (better-sqlite3)
  SQLITE_CONSTRAINT_NOTNULL: 'not_null',
  SQLITE_CONSTRAINT_CHECK: 'check',
  SQLITE_CONSTRAINT_UNIQUE: 'unique',
  SQLITE_CONSTRAINT_PRIMARYKEY: 'unique',
  SQLITE_CONSTRAINT_FOREIGNKEY: 'foreign_key',
  // PostgreSQL (pg) SQLSTATE class 23
  '23502': 'not_null',
  '23514': 'check',
  '23505': 'unique',
  '23503': 'foreign_key',
  // PostgreSQL SQLSTATE class 22 (data exception): a value the column cannot hold
  '22P02': 'invalid_value', // invalid_text_representation (e.g. 'u1' for a UUID)
  '22001': 'invalid_value', // string_data_right_truncation
  '22003': 'invalid_value', // numeric_value_out_of_range
  '22007': 'invalid_value', // invalid_datetime_format
  '22008': 'invalid_value', // datetime_field_overflow
  // MySQL (mysql2)
  ER_BAD_NULL_ERROR: 'not_null',
  ER_NO_DEFAULT_FOR_FIELD: 'not_null',
  ER_CHECK_CONSTRAINT_VIOLATED: 'check',
  ER_DUP_ENTRY: 'unique',
  ER_NO_REFERENCED_ROW: 'foreign_key',
  ER_NO_REFERENCED_ROW_2: 'foreign_key',
  ER_ROW_IS_REFERENCED: 'foreign_key',
  ER_ROW_IS_REFERENCED_2: 'foreign_key',
  ER_DATA_TOO_LONG: 'invalid_value',
  ER_TRUNCATED_WRONG_VALUE: 'invalid_value',
  ER_TRUNCATED_WRONG_VALUE_FOR_FIELD: 'invalid_value',
  ER_WRONG_VALUE_COUNT: 'invalid_value',
  ER_WRONG_VALUE_COUNT_ON_ROW: 'invalid_value',
  ER_WARN_DATA_OUT_OF_RANGE: 'invalid_value',
};

/** Message patterns that name the offending column (SQLite `table.column`, MySQL quoted names). */
const FIELD_PATTERNS: readonly RegExp[] = [
  /(?:NOT NULL|UNIQUE) constraint failed: \w+\.(\w+)/,
  /Column '(\w+)' cannot be null/,
  /Field '(\w+)' doesn't have a default value/,
  /for column '(\w+)'/,
];

function hasStringCode(err: unknown): err is { code: string; message?: unknown } {
  return typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'string';
}

/**
 * Classifies a database driver error as a constraint violation.
 *
 * @param err - Anything thrown by a database driver.
 * @returns The constraint kind, or `null` if `err` is not a recognised constraint violation.
 */
export function constraintKind(err: unknown): ConstraintKind | null {
  if (!hasStringCode(err)) return null;
  return Object.hasOwn(CONSTRAINT_CODES, err.code) ? (CONSTRAINT_CODES[err.code] ?? null) : null;
}

/** The offending column, when the driver reports it (pg `column`, or parsed from the message). */
function violatedField(err: { code: string; message?: unknown }): string | undefined {
  const column = (err as { column?: unknown }).column;
  if (typeof column === 'string' && column !== '') return column;
  const message = typeof err.message === 'string' ? err.message : '';
  for (const pattern of FIELD_PATTERNS) {
    const field = pattern.exec(message)?.[1];
    if (field !== undefined) return field;
  }
  return undefined;
}

/**
 * Maps a database constraint violation to the HTTP error the client should see:
 * NOT NULL, CHECK and invalid values → ValidationError (400), UNIQUE/PRIMARY KEY and FOREIGN KEY →
 * ConflictError (409). `details` carries `constraint` and, when known, `field`.
 *
 * @param err - Anything thrown while handling a request.
 * @returns The mapped error, or `null` if `err` is not a constraint violation.
 */
export function constraintViolationError(err: unknown): SysmaraError | null {
  const kind = constraintKind(err);
  if (kind === null || !hasStringCode(err)) return null;
  const field = kind === 'check' || kind === 'foreign_key' ? undefined : violatedField(err);
  const details: Record<string, unknown> = { constraint: kind, ...(field !== undefined ? { field } : {}) };
  // The driver error stays reachable for logs; clients only see message and details.
  const cause: ErrorOptions = { cause: err };
  switch (kind) {
    case 'not_null':
      return new ValidationError(
        field !== undefined ? `Missing value for required field: ${field}` : 'Missing value for a required field',
        details,
        cause,
      );
    case 'check':
      return new ValidationError('A field value violates a constraint', details, cause);
    case 'invalid_value':
      return new ValidationError(
        field !== undefined
          ? `Invalid value for field: ${field} (wrong type, too long or out of range)`
          : 'A field value has the wrong type, is too long or is out of range',
        details,
        cause,
      );
    case 'unique':
      return new ConflictError(
        field !== undefined ? `A record with this ${field} already exists` : 'A record with the same unique value already exists',
        details,
        cause,
      );
    case 'foreign_key':
      return new ConflictError(
        'The operation violates a reference between records (the referenced record does not exist, or the record is still referenced)',
        details,
        cause,
      );
  }
}
