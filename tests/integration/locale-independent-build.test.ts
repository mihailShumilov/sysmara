/**
 * Build output must not depend on the process locale: the same specs built
 * under LANG=C and LANG=lt_LT.UTF-8 (Lithuanian collation sorts "y" between
 * "i" and "k") must produce byte-identical trees. Each build runs in its own
 * process, because the ICU default locale is fixed at process start.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '../..');
const VITE_NODE = join(ROOT, 'node_modules', '.bin', 'vite-node');
const LOCALES = ['C', 'lt_LT.UTF-8'];

/** Spec names whose order differs between code-point and Lithuanian collation. */
const LOCALE_SENSITIVE_ENTITIES = ['item_y', 'item_k', 'item_i', 'Item_z'].map((name) => ({
  name,
  description: name,
  module: 'users',
  fields: [{ name: 'id', type: 'string', required: true }],
}));

/** Prefix of the canary line the child prints before building. */
const CANARY = 'LOCALE_CANARY ';

/**
 * The child first reports which collation is active, so the test can tell a
 * real lt_LT run (where "y" sorts before "k") from a runner without lt_LT ICU
 * data, which would silently fall back to root collation and prove nothing.
 */
const BUILD_SCRIPT = `
import { commandBuild } from ${JSON.stringify(join(ROOT, 'src/cli/commands/build.ts'))};
const dir = process.argv[2];
process.stdout.write(${JSON.stringify(CANARY)} + JSON.stringify({
  locale: new Intl.Collator().resolvedOptions().locale,
  yBeforeK: 'y'.localeCompare('k') < 0,
}) + '\\n');
console.log = () => {};
await commandBuild(dir, {
  name: 'locale', version: '0.1.0', specDir: './system', appDir: './app',
  frameworkDir: './.framework', generatedDir: './app/generated',
  port: 3000, host: '0.0.0.0', logLevel: 'info',
  database: { adapter: 'sysmara-orm', provider: 'postgresql' },
}, true);
`;

const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

async function snapshotTree(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(dir, join(entry.parentPath, entry.name));
    if (path.startsWith('system') || path === 'build.ts') continue;
    files.set(path, await readFile(join(dir, path), 'utf-8'));
  }
  return files;
}

/** The collation the child process reported (see {@link BUILD_SCRIPT}). */
interface Canary {
  locale: string;
  yBeforeK: boolean;
}

interface LocaleBuild {
  files: Map<string, string>;
  canary: Canary;
}

function parseCanary(stdout: string): Canary {
  const line = stdout.split('\n').find((l) => l.startsWith(CANARY));
  if (line === undefined) throw new Error(`child printed no locale canary:\n${stdout}`);
  return JSON.parse(line.slice(CANARY.length)) as Canary;
}

/** Builds `system/` copied from `specDir` (plus extra spec files) under the given LANG. */
async function buildUnder(lang: string, specDir: string, extraEntities: unknown[]): Promise<LocaleBuild> {
  const dir = await mkdtemp(join(tmpdir(), 'sysmara-locale-'));
  dirs.push(dir);
  await cp(specDir, join(dir, 'system'), { recursive: true });
  if (extraEntities.length > 0) {
    const entitiesFile = join(dir, 'system', 'entities.yaml');
    const existing = await readFile(entitiesFile, 'utf-8');
    const extra = extraEntities.map((e) => `  - ${JSON.stringify(e)}`).join('\n');
    await writeFile(entitiesFile, `${existing.trimEnd()}\n${extra}\n`);
  }
  const script = join(dir, 'build.ts');
  await writeFile(script, BUILD_SCRIPT);
  const { stdout } = await run(VITE_NODE, [script, dir], {
    cwd: ROOT,
    env: { ...process.env, LANG: lang, LC_ALL: lang, SOURCE_DATE_EPOCH: '1700000000' },
  });
  return { files: await snapshotTree(dir), canary: parseCanary(stdout) };
}

describe('locale-independent build output', () => {
  it('examples/saas-billing (with locale-sensitive entity names) builds identically under LANG=C and lt_LT', async (ctx) => {
    const specDir = join(ROOT, 'examples', 'saas-billing', 'system');
    const [c, lt] = await Promise.all(LOCALES.map((lang) => buildUnder(lang, specDir, LOCALE_SENSITIVE_ENTITIES)));
    if (!c || !lt) throw new Error('missing build');
    // Without lt_LT collation in the child, the comparison would pass vacuously.
    expect(c.canary.yBeforeK).toBe(false);
    if (!lt.canary.yBeforeK) {
      ctx.skip(
        `lt_LT collation is not active in the child process (ICU resolved "${lt.canary.locale}"); ` +
          'this runner lacks lt_LT ICU data (use a full-icu Node build), so locale independence cannot be shown here',
      );
      return;
    }
    expect(lt.canary.locale).toMatch(/^lt/);
    const first = c.files;
    const second = lt.files;
    expect(first.size).toBeGreaterThan(20);
    expect([...second.keys()].sort()).toEqual([...first.keys()].sort());
    for (const [path, content] of first) {
      expect(second.get(path), path).toBe(content);
    }
    // Code-point order: uppercase before lowercase, and i < k < y.
    const graph = JSON.parse(first.get(join('.framework', 'system-graph.json')) ?? '{}') as { nodes: Array<{ id: string }> };
    const ids = graph.nodes.map((n) => n.id).filter((id) => /^entity:item_/i.test(id));
    expect(ids).toEqual(['entity:Item_z', 'entity:item_i', 'entity:item_k', 'entity:item_y']);
  }, 60_000);
});
