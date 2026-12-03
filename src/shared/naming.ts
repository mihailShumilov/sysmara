/**
 * @module shared/naming
 *
 * Case-conversion and pluralisation helpers for turning spec names
 * (`billing_cycle`, `create-order`) into identifiers in generated code.
 * Dependency-free; every generator and database adapter imports these
 * instead of keeping its own copy.
 */

/**
 * Converts a hyphen- or underscore-delimited string to PascalCase.
 *
 * @param str - The input string (e.g., `"create-order"` or `"create_order"`).
 * @returns The PascalCase version of the string (e.g., `"CreateOrder"`).
 */
export function toPascalCase(str: string): string {
  return str
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * Converts a hyphen- or underscore-delimited string to camelCase.
 *
 * @param str - The input string (e.g., `"create-order"` or `"create_order"`).
 * @returns The camelCase version of the string (e.g., `"createOrder"`).
 */
export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/**
 * Pluralizes an English noun well enough for relation field names
 * (`category` → `categories`, `box` → `boxes`, `post` → `posts`).
 *
 * Not to be confused with `pluralizeResource` in `model/capability-semantics`,
 * which deliberately uses a naive rule for route paths.
 *
 * @param word - The singular word (camelCase)
 * @returns The plural form
 */
export function pluralize(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Renders a spec name as a TypeScript property key: bare when it is a valid
 * identifier (`due_date`), otherwise a quoted string literal (`"due-date"`).
 *
 * @param name - The field name from the specs.
 * @returns Source text usable as an interface member or object-literal key.
 */
export function tsPropertyKey(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/**
 * Renders a property read: `obj.name` for identifiers, `obj["due-date"]` otherwise.
 *
 * @param object - Source text of the object expression.
 * @param name - The property name.
 * @returns Source text of the property access.
 */
export function tsPropertyAccess(object: string, name: string): string {
  return IDENTIFIER.test(name) ? `${object}.${name}` : `${object}[${JSON.stringify(name)}]`;
}

/**
 * Renders a value as a single-quoted TypeScript string literal, escaping
 * backslashes, quotes and control characters (`it's` → `'it\'s'`).
 *
 * @param value - The text to quote.
 * @returns Source text of the string literal.
 */
export function tsStringLiteral(value: string): string {
  const body = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
  return `'${body}'`;
}

/**
 * Makes text safe inside a generated block comment: a comment terminator
 * (`*` followed by `/`) is broken up so it cannot end the comment early.
 *
 * @param text - Free text from the specs (descriptions, rules).
 * @returns The text, safe to place between `/*` and its terminator.
 */
export function tsCommentText(text: string): string {
  return text.replace(/\*\//g, '*\\/');
}
