import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readPackageVersion } from '../../src/cli/version.js';

describe('readPackageVersion', () => {
  it('reports the version from the package.json shipped with the CLI', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as {
      version: string;
    };
    expect(readPackageVersion()).toBe(pkg.version);
    expect(readPackageVersion()).not.toBe('0.8.0');
  });

  it('reads an explicit package.json location', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
    try {
      const file = join(dir, 'package.json');
      await writeFile(file, JSON.stringify({ name: 'x', version: '9.9.9' }));
      expect(readPackageVersion(pathToFileURL(file))).toBe('9.9.9');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('falls back to "unknown" when package.json is missing or has no version', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
    try {
      expect(readPackageVersion(pathToFileURL(join(dir, 'missing.json')))).toBe('unknown');
      const file = join(dir, 'package.json');
      await writeFile(file, JSON.stringify({ name: 'x' }));
      expect(readPackageVersion(pathToFileURL(file))).toBe('unknown');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
