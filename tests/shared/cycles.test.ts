import { describe, it, expect } from 'vitest';
import { findCycles, findModuleCycles } from '../../src/shared/cycles.js';

const graph = (o: Record<string, string[]>) => new Map(Object.entries(o));

describe('shared/findCycles', () => {
  it('returns [] for a DAG', () => {
    expect(findCycles(['a', 'b', 'c'], graph({ a: ['b', 'c'], b: ['c'], c: [] }))).toEqual([]);
  });

  it('reports back-edges as closed paths in discovery order', () => {
    const g = graph({ a: ['b'], b: ['c', 'a'], c: ['b'] });
    expect(findCycles(['a', 'b', 'c'], g)).toEqual([
      ['b', 'c', 'b'],
      ['a', 'b', 'a'],
    ]);
  });

  it('reports self-edges and ignores unknown neighbours', () => {
    expect(findCycles(['a'], graph({ a: ['a', 'zzz'] }))).toEqual([['a', 'a']]);
  });

  it('visits roots in the given order', () => {
    const g = graph({ a: ['b'], b: ['a'] });
    expect(findCycles(['b', 'a'], g)).toEqual([['b', 'a', 'b']]);
  });

  it('handles deep chains without blowing the result up', () => {
    const n = 500;
    const g = new Map<string, string[]>();
    for (let i = 0; i < n; i++) g.set(`n${i}`, [`n${(i + 1) % n}`]);
    const cycles = findCycles(g.keys(), g);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toHaveLength(n + 1);
  });
});

describe('shared/findModuleCycles', () => {
  const mod = (name: string, allowedDependencies: string[]) => ({ name, allowedDependencies });

  it('finds cycles over allowedDependencies in declaration order', () => {
    expect(findModuleCycles([mod('a', ['b']), mod('b', ['a']), mod('c', [])])).toEqual([['a', 'b', 'a']]);
  });

  it('reports a self-dependency unless selfDependencies is false', () => {
    const modules = [mod('a', ['a'])];
    expect(findModuleCycles(modules)).toEqual([['a', 'a']]);
    expect(findModuleCycles(modules, { selfDependencies: false })).toEqual([]);
  });
});
