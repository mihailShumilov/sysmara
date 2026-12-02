import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandInit } from '../../src/cli/commands/init.js';
import { commandScaffold } from '../../src/cli/commands/scaffold.js';
import { resolveConfig } from '../../src/runtime/config.js';

/**
 * Property-based invariant tests are opt-in: a plain `sysmara scaffold` /
 * `sysmara build` must not drop test files into a user app.
 */
describe('scaffold property tests are opt-in', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'sysmara-proptest-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await commandInit(tmpDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(tmpDir, { recursive: true, force: true });
  });

  const propTestDir = () => join(tmpDir, 'app', 'tests', 'invariants');

  it('writes no property tests by default', async () => {
    const config = resolveConfig(join(tmpDir, 'sysmara.config.yaml'));
    const res = await commandScaffold(tmpDir, config, true);
    expect(res.written.some((p) => p.startsWith('tests/'))).toBe(false);
    expect(existsSync(propTestDir())).toBe(false);
  });

  it('writes property tests when the option is passed', async () => {
    const config = resolveConfig(join(tmpDir, 'sysmara.config.yaml'));
    const res = await commandScaffold(tmpDir, config, true, { propertyTests: true });
    const written = res.written.filter((p) => p.endsWith('.property.test.ts'));
    expect(written.length).toBeGreaterThan(0);
    expect(readdirSync(propTestDir()).length).toBe(written.length);
  });

  it('honours scaffold.propertyTests in sysmara.config.yaml', async () => {
    const cfgPath = join(tmpDir, 'sysmara.config.yaml');
    const base = resolveConfig(cfgPath);
    expect(base.scaffold).toBeUndefined();
    await writeFile(
      cfgPath,
      `name: t\nspecDir: ./system\nappDir: ./app\nscaffold:\n  propertyTests: true\n`,
    );
    const config = resolveConfig(cfgPath);
    expect(config.scaffold?.propertyTests).toBe(true);
    const res = await commandScaffold(tmpDir, config, true);
    expect(res.written.some((p) => p.endsWith('.property.test.ts'))).toBe(true);
  });

  it('lets an explicit option override the config key', async () => {
    const cfgPath = join(tmpDir, 'sysmara.config.yaml');
    await writeFile(
      cfgPath,
      `name: t\nspecDir: ./system\nappDir: ./app\nscaffold:\n  propertyTests: true\n`,
    );
    const config = resolveConfig(cfgPath);
    const res = await commandScaffold(tmpDir, config, true, { propertyTests: false });
    expect(res.written.some((p) => p.startsWith('tests/'))).toBe(false);
  });
});
