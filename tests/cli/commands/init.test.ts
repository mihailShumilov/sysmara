/**
 * `sysmara init --no-implement` scaffolds TODO stubs (like `build --no-implement`)
 * and keeps the choice in the project's npm build scripts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandInit } from '../../../src/cli/commands/init.js';
import { commandBuild } from '../../../src/cli/commands/build.js';
import { resolveConfig } from '../../../src/runtime/config.js';

let dir: string;
let log: { mock: { calls: unknown[][] } };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${String(code)})`);
  }) as typeof process.exit);
  syncBuiltinESMExports();
});

afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await rm(dir, { recursive: true, force: true });
});

async function scripts(): Promise<Record<string, string>> {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf-8')) as { scripts: Record<string, string> };
  return pkg.scripts;
}

const STUB_MARKER = "throw new Error('Not implemented";

describe('sysmara init --no-implement', () => {
  it('scaffolds TODO stubs for the starter specs', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm', noImplement: true });
    const handler = await readFile(join(dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain(STUB_MARKER);
    expect(handler).not.toContain('repo.create');
    await expect(access(join(dir, 'app', 'entities', 'user.ts'))).resolves.toBeUndefined();
  });

  it('keeps --no-implement in the npm build scripts', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm', noImplement: true });
    const s = await scripts();
    expect(s['sysmara:build']).toBe('sysmara build --no-implement');
    expect(s['build']).toBe('sysmara build --no-implement && tsc -p tsconfig.json');
  });

  it('a later sysmara build keeps the stubs (scaffold never overwrites)', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm', noImplement: true });
    await commandBuild(dir, resolveConfig(join(dir, 'sysmara.config.yaml')), true);
    const handler = await readFile(join(dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain(STUB_MARKER);
  });

  it('prints the --no-implement build as the next step', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm', noImplement: true });
    const out = log.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    expect(out).toContain('sysmara build --no-implement');
    expect(out).toContain('created app/capabilities/create_user.ts');
  });
});

describe('sysmara init (default: working handlers)', () => {
  it('leaves app/ to sysmara build and keeps plain build scripts', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm' });
    await expect(access(join(dir, 'app', 'capabilities', 'create_user.ts'))).rejects.toThrow();
    const s = await scripts();
    expect(s['sysmara:build']).toBe('sysmara build');
    expect(s['build']).toBe('sysmara build && tsc -p tsconfig.json');
  });

  it('then sysmara build writes working handlers', async () => {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm' });
    await commandBuild(dir, resolveConfig(join(dir, 'sysmara.config.yaml')), true);
    const handler = await readFile(join(dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).not.toContain(STUB_MARKER);
    expect(handler).toContain('repo.create');
  });
});
