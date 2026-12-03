/**
 * @module tests/integration/package-manifest
 * Pins the npm publish whitelist so secrets (benchmarks/.env), coverage output,
 * stale build artefacts and dev configs can never be shipped to the registry.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

interface Manifest {
  files?: string[];
  bin?: Record<string, string>;
  scripts?: Record<string, string>;
}

const manifest = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'),
) as Manifest;

describe('package.json publish whitelist', () => {
  it('declares an explicit files whitelist limited to dist and top-level docs', () => {
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE', 'BOOTSTRAP.md', 'CHANGELOG.md']);
  });

  it('ships the bin from inside dist', () => {
    for (const target of Object.values(manifest.bin ?? {})) {
      expect(target.replace(/^\.\//, '').startsWith('dist/')).toBe(true);
    }
  });

  it('cleans dist before every build so removed sources never linger', () => {
    expect(manifest.scripts?.['prebuild']).toBe('npm run clean');
  });

  it('every whitelisted top-level file exists', () => {
    for (const f of manifest.files ?? []) {
      if (f === 'dist') continue;
      expect(existsSync(new URL(`../../${f}`, import.meta.url))).toBe(true);
    }
  });

  it('has no .npmignore that could re-include files', () => {
    expect(existsSync(new URL('../../.npmignore', import.meta.url))).toBe(false);
  });
});
