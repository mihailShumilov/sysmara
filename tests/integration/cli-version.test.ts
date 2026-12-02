import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCliVersion } from '../../src/cli/version.js';

describe('CLI version', () => {
  it('matches package.json', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { version: string };
    expect(readCliVersion()).toBe(pkg.version);
  });

  it('falls back when package.json is unreadable or has no version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sysmara-ver-'));
    try {
      expect(readCliVersion(pathToFileURL(join(dir, 'missing.json')))).toBe('0.0.0-unknown');
      writeFileSync(join(dir, 'p.json'), '{}');
      expect(readCliVersion(pathToFileURL(join(dir, 'p.json')))).toBe('0.0.0-unknown');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('source never hard-codes a version string', () => {
    const src = readFileSync(resolve(__dirname, '../../src/cli/index.ts'), 'utf8');
    expect(src).not.toMatch(/const VERSION = ['"]\d/);
  });
});
