/**
 * @module shared/code-point-order
 * Locale-independent string ordering for generated artifacts.
 *
 * `String.prototype.localeCompare` follows the process locale (LANG/LC_ALL)
 * and the ICU build, so the same specs could produce differently ordered
 * output on different machines. Everything SysMARA writes (system graph,
 * system map, change plans) is sorted with {@link compareCodePoints} instead.
 */

/**
 * Compares two strings by Unicode code point.
 *
 * Unlike plain `<` (UTF-16 code-unit order), characters above U+FFFF sort
 * after every BMP character, so the order matches a byte-wise comparison of
 * the UTF-8 encodings.
 *
 * @param a - First string.
 * @param b - Second string.
 * @returns A negative number if `a` sorts first, positive if `b` does, 0 if equal.
 */
export function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  // Without surrogates, UTF-16 code-unit order (`<`) already is code-point order.
  if (!SURROGATE.test(a) && !SURROGATE.test(b)) return a < b ? -1 : 1;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca !== cb) return codePointRank(ca) - codePointRank(cb);
  }
  return a.length - b.length;
}

/** Matches any UTF-16 surrogate code unit (paired or lone). */
const SURROGATE = /[\uD800-\uDFFF]/;

/**
 * Maps a UTF-16 code unit so that surrogates (which encode code points above
 * U+FFFF) rank after U+E000–U+FFFF while every other unit keeps its order.
 */
function codePointRank(unit: number): number {
  if (unit >= 0xd800 && unit <= 0xdfff) return unit + 0x2000;
  if (unit >= 0xe000) return unit - 0x800;
  return unit;
}
