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
