/**
 * Test-only helpers that replace non-null assertions (`!`) and throwaway
 * destructuring with explicit, self-describing checks.
 */

/**
 * Returns `value` when it is neither `null` nor `undefined`; otherwise throws,
 * failing the current test with a readable message instead of a TypeError.
 */
export function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what} to be defined`);
  }
  return value;
}

/** Returns a shallow copy of `obj` without `key`. */
export function omit<T extends object, K extends keyof T>(obj: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key)) as Omit<T, K>;
}
