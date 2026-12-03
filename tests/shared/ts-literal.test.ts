import { describe, it, expect } from 'vitest';
import { TsExpression, tsLiteral, tsLineCommentText } from '../../src/shared/ts-literal.js';

describe('tsLiteral', () => {
  it('renders scalars as JSON', () => {
    expect(tsLiteral('it\'s "x"')).toBe('"it\'s \\"x\\""');
    expect(tsLiteral(3)).toBe('3');
    expect(tsLiteral(true)).toBe('true');
    expect(tsLiteral(null)).toBe('null');
    expect(tsLiteral(undefined)).toBe('undefined');
    expect(tsLiteral(Number.NaN)).toBe('NaN');
    expect(tsLiteral(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
  });

  it('sorts object keys by code point, whatever the insertion order', () => {
    const a = tsLiteral({ b: 1, a: { z: [], y: {} }, B: 2 });
    const b = tsLiteral({ B: 2, a: { y: {}, z: [] }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{\n  "B": 2,\n  "a": {\n    "y": {},\n    "z": [],\n  },\n  "b": 1,\n}');
  });

  it('keeps array order and indents nested values', () => {
    expect(tsLiteral([2, 1, ['x']], '  ')).toBe('[\n    2,\n    1,\n    [\n      "x",\n    ],\n  ]');
  });

  it('embeds expressions verbatim', () => {
    expect(tsLiteral({ p: [new TsExpression('policies["a"]')] })).toBe('{\n  "p": [\n    policies["a"],\n  ],\n}');
  });

  it('defines __proto__ as an own key (computed), not the prototype', () => {
    const source = tsLiteral(Object.fromEntries([['__proto__', 1]]));
    expect(source).toBe('{\n  ["__proto__"]: 1,\n}');
    const value = new Function(`return ${source};`)() as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(['__proto__']);
  });
});

describe('tsLineCommentText', () => {
  it('flattens line terminators so spec text cannot leave a // comment', () => {
    expect(tsLineCommentText('a\nb\r\nc d')).toBe('a b c d');
  });
});
