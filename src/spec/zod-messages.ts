/**
 * @module spec/zod-messages
 *
 * Stable, user-facing wording for schema validation issues.
 *
 * SysMARA surfaces zod issue messages directly in `sysmara validate`,
 * `sysmara build` and config errors. Zod 4 changed its default English
 * messages (e.g. `Required` became `Invalid input: expected string, received
 * undefined`). To keep CLI output and diagnostics stable across zod majors,
 * every internal `safeParse` call passes {@link specErrorMap}, which
 * reproduces the wording SysMARA has always emitted. Messages set explicitly
 * on a schema (such as the route path regex message) still take precedence.
 */

import type { z } from 'zod';

/** Classifies a value the way SysMARA reports it in "received ..." messages. */
function describeType(input: unknown): string {
  if (input === undefined) return 'undefined';
  if (input === null) return 'null';
  if (Array.isArray(input)) return 'array';
  if (typeof input === 'number') return Number.isNaN(input) ? 'nan' : 'number';
  if (input instanceof Date) return 'date';
  if (input instanceof Map) return 'map';
  if (input instanceof Set) return 'set';
  if (input instanceof Promise) return 'promise';
  return typeof input;
}

/** Renders a list of allowed values as `'a' | 'b' | 3`. */
function joinValues(values: readonly unknown[], separator = ' | '): string {
  return values.map((v) => (typeof v === 'string' ? `'${v}'` : String(v))).join(separator);
}

/** Maps zod 4 `expected` type names onto the names SysMARA reports. */
function expectedName(expected: string): string {
  if (expected === 'int') return 'integer';
  if (expected === 'record') return 'object';
  return expected;
}

type SizeIssue = { origin: string; inclusive?: boolean; exact?: boolean };

/** Message for a `too_small` issue. */
function tooSmallMessage(issue: SizeIssue & { minimum: number | bigint }): string {
  const { origin, exact, inclusive } = issue;
  const min = String(issue.minimum);
  if (origin === 'array' || origin === 'set') {
    return `Array must contain ${exact ? 'exactly' : inclusive ? 'at least' : 'more than'} ${min} element(s)`;
  }
  if (origin === 'string') {
    return `String must contain ${exact ? 'exactly' : inclusive ? 'at least' : 'over'} ${min} character(s)`;
  }
  if (origin === 'number' || origin === 'bigint') {
    return `Number must be ${exact ? 'exactly equal to ' : inclusive ? 'greater than or equal to ' : 'greater than '}${min}`;
  }
  return 'Invalid input';
}

/** Message for a `too_big` issue. */
function tooBigMessage(issue: SizeIssue & { maximum: number | bigint }): string {
  const { origin, exact, inclusive } = issue;
  const max = String(issue.maximum);
  if (origin === 'array' || origin === 'set') {
    return `Array must contain ${exact ? 'exactly' : inclusive ? 'at most' : 'less than'} ${max} element(s)`;
  }
  if (origin === 'string') {
    return `String must contain ${exact ? 'exactly' : inclusive ? 'at most' : 'under'} ${max} character(s)`;
  }
  if (origin === 'number') {
    return `Number must be ${exact ? 'exactly' : inclusive ? 'less than or equal to' : 'less than'} ${max}`;
  }
  if (origin === 'bigint') {
    return `BigInt must be ${exact ? 'exactly' : inclusive ? 'less than or equal to' : 'less than'} ${max}`;
  }
  return 'Invalid input';
}

/** Message for an `invalid_type` issue. */
function invalidTypeMessage(expected: string, input: unknown): string {
  if (input === undefined) return 'Required';
  if (expected === 'number' && typeof input === 'number' && !Number.isNaN(input) && !Number.isFinite(input)) {
    return 'Number must be finite';
  }
  if (expected === 'int' && typeof input === 'number' && !Number.isInteger(input)) {
    return 'Expected integer, received float';
  }
  return `Expected ${expectedName(expected)}, received ${describeType(input)}`;
}

/** Message for an `invalid_value` issue (enum and literal mismatches). */
function invalidValueMessage(values: readonly unknown[], input: unknown): string {
  if (input === undefined) return 'Required';
  if (typeof input !== 'string' && values.every((v) => typeof v === 'string')) {
    return `Expected ${joinValues(values)}, received ${describeType(input)}`;
  }
  return `Invalid enum value. Expected ${joinValues(values)}, received '${String(input)}'`;
}

/** Message for an `invalid_format` issue (string formats and regexes). */
function invalidFormatMessage(issue: { format: string; prefix?: unknown; suffix?: unknown; includes?: unknown }): string {
  switch (issue.format) {
    case 'regex':
      return 'Invalid';
    case 'starts_with':
      return `Invalid input: must start with "${String(issue.prefix)}"`;
    case 'ends_with':
      return `Invalid input: must end with "${String(issue.suffix)}"`;
    case 'includes':
      return `Invalid input: must include "${String(issue.includes)}"`;
    default:
      return `Invalid ${issue.format}`;
  }
}

/**
 * Zod error map that produces SysMARA's stable validation wording.
 * Pass it to `safeParse(value, { error: specErrorMap })`. Returns `undefined`
 * for issue kinds it does not recognise, deferring to zod's own message.
 */
export const specErrorMap: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type':
      return invalidTypeMessage(issue.expected, issue.input);
    case 'invalid_value':
      return invalidValueMessage(issue.values, issue.input);
    case 'too_small':
      return tooSmallMessage(issue);
    case 'too_big':
      return tooBigMessage(issue);
    case 'invalid_format':
      return invalidFormatMessage(issue);
    case 'invalid_union':
    case 'custom':
      return 'Invalid input';
    case 'unrecognized_keys':
      return `Unrecognized key(s) in object: ${joinValues(issue.keys, ', ')}`;
    case 'not_multiple_of':
      return `Number must be a multiple of ${String(issue.divisor)}`;
    default:
      return undefined;
  }
};

/** Joins a zod issue path into the dotted form used in diagnostics (`fields.0.name`). */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  return path.map((segment) => String(segment)).join('.');
}
