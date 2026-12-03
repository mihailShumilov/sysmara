import { describe, it, expect } from 'vitest';
import { compareCodePoints } from '../../src/shared/code-point-order.js';

describe('shared/code-point-order compareCodePoints', () => {
  it('orders by Unicode code point, not by locale collation', () => {
    const sorted = ['b', 'B', 'a', 'Z', '_x', 'é', 'f', 'item_y', 'item_k', 'item_i'].sort(compareCodePoints);
    expect(sorted).toEqual(['B', 'Z', '_x', 'a', 'b', 'f', 'item_i', 'item_k', 'item_y', 'é']);
  });

  it('returns 0 for equal strings and orders prefixes first', () => {
    expect(compareCodePoints('abc', 'abc')).toBe(0);
    expect(compareCodePoints('', '')).toBe(0);
    expect(compareCodePoints('user', 'user_role')).toBeLessThan(0);
    expect(compareCodePoints('user_role', 'user')).toBeGreaterThan(0);
    expect(compareCodePoints('', 'a')).toBeLessThan(0);
  });

  it('sorts astral code points after the whole BMP (unlike UTF-16 code-unit order)', () => {
    const astral = '\u{1F600}'; // U+1F600, encoded as surrogates D83D DE00
    const highBmp = '～'; // U+FF5E
    expect(astral < highBmp).toBe(true); // plain JS comparison gets this wrong
    expect(compareCodePoints(astral, highBmp)).toBeGreaterThan(0);
    expect(compareCodePoints(highBmp, astral)).toBeLessThan(0);
    expect(compareCodePoints('퟿', astral)).toBeLessThan(0);
  });

  it('is antisymmetric', () => {
    const values = ['a', 'A', '_', '\u{1F600}', '～', 'é', 'e', ''];
    for (const a of values) {
      for (const b of values) {
        expect(Math.sign(compareCodePoints(a, b)) + Math.sign(compareCodePoints(b, a))).toBe(0);
      }
    }
  });
});
