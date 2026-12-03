/**
 * @module scaffold/type-utils
 * Shared type-mapping utilities used by both the capability compiler
 * and the scaffold generator to convert spec types to TypeScript.
 */

import { tsCommentText, tsPropertyKey } from '../shared/naming.js';

/**
 * Maps a specification-level type name to its TypeScript equivalent.
 *
 * Handles common aliases such as `"integer"`, `"float"`, `"decimal"` (all map to
 * `number`), `"bool"` (maps to `boolean`), and temporal types like `"date"`,
 * `"datetime"`, `"timestamp"` (all map to `Date`). Array types (`"string[]"`,
 * `"number[]"`, `"boolean[]"`) and object types (`"object"`, `"json"`) are also
 * supported. Unrecognized types fall back to `"unknown"`.
 *
 * @param specType - The type string from the capability specification (case-insensitive).
 * @returns The corresponding TypeScript type as a string.
 */
export function mapFieldType(specType: string): string {
  switch (specType.toLowerCase()) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
    case 'float':
    case 'decimal':
      return 'number';
    case 'boolean':
    case 'bool':
      return 'boolean';
    case 'date':
    case 'datetime':
    case 'timestamp':
      return 'Date';
    case 'string[]':
      return 'string[]';
    case 'number[]':
      return 'number[]';
    case 'boolean[]':
      return 'boolean[]';
    case 'object':
    case 'json':
      return 'Record<string, unknown>';
    case 'enum':
      return 'string';
    case 'reference':
      return 'string';
    default:
      return 'unknown';
  }
}

/**
 * Renders spec fields (entity fields or capability inputs/outputs) as
 * TypeScript interface property lines: optional fields get `?`, and a
 * description becomes a JSDoc comment above its property (with comment
 * terminators escaped, so spec text cannot end the comment early).
 *
 * @param fields - The fields to render.
 * @param indent - Whitespace prepended to every line.
 * @returns The newline-joined property declarations.
 */
export function renderFieldLines(
  fields: ReadonlyArray<{ name: string; type: string; required: boolean; description?: string }>,
  indent = '  ',
): string {
  return fields
    .map((f) => {
      const optional = f.required ? '' : '?';
      const desc = f.description ? `${indent}/** ${tsCommentText(f.description)} */\n` : '';
      return `${desc}${indent}${tsPropertyKey(f.name)}${optional}: ${mapFieldType(f.type)};`;
    })
    .join('\n');
}
