/**
 * @module shared/ts-literal
 * Renders spec-derived data as byte-stable TypeScript source for generated
 * files: object keys in code-point order (never insertion or locale order),
 * two-space indentation, every string JSON-escaped, and a trailing comma on
 * every multi-line entry so a new entry is a one-line diff.
 */

import { compareCodePoints } from './code-point-order.js';

/** Source text embedded verbatim by {@link tsLiteral} (e.g. a reference to an imported constant). */
export class TsExpression {
  constructor(readonly code: string) {}
}

/** Object-literal key text: quoted, and computed for `__proto__` (a plain `"__proto__":` would set the prototype). */
function literalKey(key: string): string {
  const quoted = JSON.stringify(key);
  return key === '__proto__' ? `[${quoted}]` : quoted;
}

/**
 * Renders a JSON-like value as a TypeScript expression.
 *
 * @param value - Plain data (objects, arrays, strings, numbers, booleans, `null`)
 *   and {@link TsExpression}s, which are embedded as they are.
 * @param indent - Indentation of the line the expression starts on.
 * @returns The source text.
 */
export function tsLiteral(value: unknown, indent = ''): string {
  if (value instanceof TsExpression) return value.code;
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') {
    // Non-finite numbers have no JSON form; JSON.stringify would turn them into null.
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    return JSON.stringify(value);
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${inner}${tsLiteral(item, inner)},`).join('\n')}\n${indent}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareCodePoints);
  if (keys.length === 0) return '{}';
  return `{\n${keys.map((key) => `${inner}${literalKey(key)}: ${tsLiteral(record[key], inner)},`).join('\n')}\n${indent}}`;
}

/**
 * Makes spec text safe inside a generated `//` comment: line terminators
 * become spaces, so the text cannot end the comment and start code.
 *
 * @param text - Free text from the specs (e.g. a capability name).
 * @returns Single-line text.
 */
export function tsLineCommentText(text: string): string {
  return text.replace(/[\r\n\u2028\u2029]+/g, ' ');
}
