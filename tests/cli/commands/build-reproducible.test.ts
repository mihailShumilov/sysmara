import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { commandBuild } from '../../../src/cli/commands/build.js';
import type { SysmaraConfig } from '../../../src/types/index.js';

const EXAMPLE = resolve(import.meta.dirname, '../../../examples/saas-billing');
const EPOCH = '1700000000';
const EPOCH_ISO = '2023-11-14T22:13:20.000Z';

function makeConfig(): SysmaraConfig {
  return {
    name: 'saas-billing',
    version: '0.1.0',
    specDir: './system',
    appDir: './app',
    frameworkDir: './.framework',
    generatedDir: './app/generated',
    port: 3000,
    host: '0.0.0.0',
    logLevel: 'info',
    database: { adapter: 'sysmara-orm', provider: 'postgresql' },
  };
}

/** Copies the example's specs (not its app/) into a fresh temp project. */
async function freshProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sysmara-repro-'));
  await cp(join(EXAMPLE, 'system'), join(dir, 'system'), { recursive: true });
  return dir;
}

/** Every file under `dir` except the specs, keyed by relative path. */
async function snapshotTree(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(dir, join(entry.parentPath, entry.name));
    if (path.startsWith('system')) continue;
    files.set(path, await readFile(join(dir, path), 'utf-8'));
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const dirs: string[] = [];
let savedEpoch: string | undefined;

beforeEach(() => {
  savedEpoch = process.env.SOURCE_DATE_EPOCH;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${String(code)})`);
  }) as typeof process.exit);
  syncBuiltinESMExports();
});

afterEach(async () => {
  if (savedEpoch === undefined) delete process.env.SOURCE_DATE_EPOCH;
  else process.env.SOURCE_DATE_EPOCH = savedEpoch;
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function build(): Promise<Map<string, string>> {
  const dir = await freshProject();
  dirs.push(dir);
  await commandBuild(dir, makeConfig(), true);
  return snapshotTree(dir);
}

describe('reproducible builds (examples/saas-billing)', () => {
  it('two builds with SOURCE_DATE_EPOCH produce byte-identical trees', async () => {
    process.env.SOURCE_DATE_EPOCH = EPOCH;
    const first = await build();
    await new Promise((r) => setTimeout(r, 5));
    const second = await build();
    expect(first.size).toBeGreaterThan(20);
    expect([...second.keys()]).toEqual([...first.keys()]);
    for (const [path, content] of first) {
      expect(second.get(path), path).toBe(content);
    }
  });

  it('every .framework timestamp is the SOURCE_DATE_EPOCH instant', async () => {
    process.env.SOURCE_DATE_EPOCH = EPOCH;
    const tree = await build();
    for (const file of ['system-graph.json', 'system-map.json', 'generated-manifest.json']) {
      const json = JSON.parse(tree.get(join('.framework', file)) ?? '{}') as { generatedAt?: string };
      expect(json.generatedAt, file).toBe(EPOCH_ISO);
    }
    const diagnostics = JSON.parse(tree.get(join('.framework', 'diagnostics.json')) ?? '{}') as { timestamp?: string };
    expect(diagnostics.timestamp).toBe(EPOCH_ISO);
  });

  it('without SOURCE_DATE_EPOCH only the .framework timestamps differ between builds', async () => {
    delete process.env.SOURCE_DATE_EPOCH;
    const first = await build();
    await new Promise((r) => setTimeout(r, 5));
    const second = await build();
    const strip = (s: string): string => s.replace(/"(generatedAt|timestamp)": "[^"]*"/g, '"$1": ""');
    for (const [path, content] of first) {
      expect(strip(second.get(path) ?? ''), path).toBe(strip(content));
    }
  });

  it('generated source files carry no timestamps', async () => {
    process.env.SOURCE_DATE_EPOCH = EPOCH;
    const tree = await build();
    for (const [path, content] of tree) {
      if (path.startsWith('.framework')) continue;
      expect(content, path).not.toMatch(/Generated at|generatedAt|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    }
  });
});
