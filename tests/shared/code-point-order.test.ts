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

  it('agrees in sign with a code-point reference on random strings (surrogates, U+E000–U+FFFF)', () => {
    // Reference for well-formed strings: compare the arrays of code points.
    const byCodePoints = (a: string, b: string): number => {
      const pa = Array.from(a, (ch) => ch.codePointAt(0) ?? 0);
      const pb = Array.from(b, (ch) => ch.codePointAt(0) ?? 0);
      for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
        const x = pa[i] ?? 0;
        const y = pb[i] ?? 0;
        if (x !== y) return x - y;
      }
      return pa.length - pb.length;
    };
    // Reference for any string (lone surrogates included): code units, with
    // surrogates ranked after U+E000–U+FFFF — the behaviour before the fast path.
    const rank = (u: number): number => (u >= 0xd800 && u <= 0xdfff ? u + 0x2000 : u >= 0xe000 ? u - 0x800 : u);
    const byUnits = (a: string, b: string): number => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a.charCodeAt(i) !== b.charCodeAt(i)) return rank(a.charCodeAt(i)) - rank(b.charCodeAt(i));
      }
      return a.length - b.length;
    };
    // Deterministic LCG so a failure reproduces.
    let seed = 0x5eed;
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed;
    };
    const wellFormed = [
      () => String.fromCharCode(0x61 + (next() % 3)), // a-c: long common prefixes
      () => String.fromCharCode(0xe000 + (next() % 0x2000)), // U+E000–U+FFFF
      () => String.fromCodePoint(0x10000 + (next() % 0x100)), // astral (surrogate pair)
      () => String.fromCharCode(0xd7f0 + (next() % 0x10)), // just below the surrogates
    ];
    const withLone = [...wellFormed, () => String.fromCharCode(0xd800 + (next() % 0x800))];
    const randomString = (pool: readonly (() => string)[]): string => {
      let s = '';
      const length = next() % 6;
      for (let i = 0; i < length; i++) s += (pool[next() % pool.length] ?? (() => 'a'))();
      return s;
    };
    const show = (s: string): string => Array.from(s, (c) => (c.codePointAt(0) ?? 0).toString(16)).join(',');
    for (const [pool, reference] of [[wellFormed, byCodePoints], [withLone, byUnits]] as const) {
      for (let i = 0; i < 10000; i++) {
        const a = randomString(pool);
        const b = next() % 4 === 0 ? a + randomString(pool) : randomString(pool);
        expect(Math.sign(compareCodePoints(a, b)), `${show(a)} vs ${show(b)}`).toBe(Math.sign(reference(a, b)));
      }
    }
  });
});
