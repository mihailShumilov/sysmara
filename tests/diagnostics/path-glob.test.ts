import { describe, it, expect } from 'vitest';
import {
  globToRegExp,
  isGlob,
  joinNormalized,
  matchesGlob,
  normalizePath,
} from '../../src/diagnostics/path-glob.js';

describe('normalizePath', () => {
  it.each([
    ['./app/generated/', 'app/generated'],
    ['app//generated/./routes', 'app/generated/routes'],
    ['app\\generated\\a.ts', 'app/generated/a.ts'],
    ['/app/x', 'app/x'],
    ['.', ''],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it('joinNormalized joins and normalizes', () => {
    expect(joinNormalized('./app/generated', 'routes/a.ts')).toBe('app/generated/routes/a.ts');
    expect(joinNormalized('', 'routes/a.ts')).toBe('routes/a.ts');
  });
});

describe('matchesGlob', () => {
  it.each([
    ['app/generated/**', 'app/generated/routes/a.ts', true],
    ['app/generated/**', 'app/generated', true],
    ['app/generated/**', './app/generated/a.ts', true],
    ['app/generated/**', 'app/generatedX/a.ts', false],
    ['app/generated/**', 'app/other/a.ts', false],
    ['app/**/a.ts', 'app/a.ts', true],
    ['app/**/a.ts', 'app/x/y/a.ts', true],
    ['app/**/a.ts', 'app/x/b.ts', false],
    ['**/*.ts', 'a.ts', true],
    ['**/*.ts', 'a/b/c.ts', true],
    ['**/*.ts', 'a/b/c.js', false],
    ['**', 'anything/at/all', true],
    ['app/*.ts', 'app/a.ts', true],
    ['app/*.ts', 'app/x/a.ts', false],
    ['app/?.ts', 'app/a.ts', true],
    ['app/?.ts', 'app/ab.ts', false],
    ['app/generated/routes/a.ts', 'app/generated/routes/a.ts', true],
    ['app/a.ts', 'app/aXts', false],
    ['app/(x)+.ts', 'app/(x)+.ts', true],
  ])('%s vs %s -> %s', (pattern, path, expected) => {
    expect(matchesGlob(pattern, path)).toBe(expected);
  });

  it('compiles to an anchored expression', () => {
    const re = globToRegExp('app/*.ts');
    expect(re.test('app/a.ts')).toBe(true);
    expect(re.test('xapp/a.ts')).toBe(false);
    expect(re.test('app/a.tsx')).toBe(false);
  });

  it('isGlob detects metacharacters', () => {
    expect(isGlob('app/**')).toBe(true);
    expect(isGlob('app/?.ts')).toBe(true);
    expect(isGlob('app/a.ts')).toBe(false);
  });
});
