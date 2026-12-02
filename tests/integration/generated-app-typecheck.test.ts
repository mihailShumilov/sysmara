/**
 * Type-checks generated implement-mode applications with the TypeScript
 * compiler API, resolving `@sysmara/core` to this package's source.
 *
 * Generated code is a contract with users' repos: a freshly generated app
 * must compile under the tsconfig that `sysmara init` writes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { commandInit } from '../../src/cli/commands/init.js';
import { commandBuild } from '../../src/cli/commands/build.js';
import { resolveConfig } from '../../src/runtime/config.js';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import type { CapabilitySpec, SystemSpecs } from '../../src/types/index.js';

const CORE_ENTRY = resolve(__dirname, '../../src/index.ts');
const TYPE_ROOTS = [resolve(__dirname, '../../node_modules/@types')];

async function listTsFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listTsFiles(full)));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out.sort();
}

/**
 * Type-checks every `app/**\/*.ts` file except generated vitest scaffolds with the
 * compiler options from generators/tsconfig.ts, returning `file:line TScode` strings
 * for diagnostics inside the app.
 */
async function typecheckApp(projectDir: string): Promise<string[]> {
  const appDir = join(projectDir, 'app');
  const files = (await listTsFiles(appDir)).filter((f) => !f.includes(`${join('generated', 'tests')}`));
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    esModuleInterop: true,
    strict: true,
    skipLibCheck: true,
    resolveJsonModule: true,
    forceConsistentCasingInFileNames: true,
    noEmit: true,
    baseUrl: projectDir,
    paths: { '@sysmara/core': [CORE_ENTRY] },
    typeRoots: TYPE_ROOTS,
    types: ['node'],
  });
  return ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file?.fileName.startsWith(appDir))
    .map((d) => {
      const file = d.file;
      const line = file ? file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1 : 0;
      return `${relative(projectDir, file?.fileName ?? '')}:${line} TS${d.code}`;
    });
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sysmara-tsc-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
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

describe('implement-mode app from `sysmara init` + `sysmara build`', () => {
  async function initAndBuild(): Promise<void> {
    await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm' });
    // build exits 1 on a fresh project (AX207, see cli/commands/build.test.ts) but
    // only after every file has been written.
    await expect(commandBuild(dir, resolveConfig(join(dir, 'sysmara.config.yaml')), true, { implement: true }))
      .rejects.toThrow('process.exit(1)');
  }

  it('currently fails tsc only in the read handler', async () => {
    await initAndBuild();
    expect(await typecheckApp(dir)).toEqual(['app/capabilities/get_user.ts:43 TS2352']);
  }, 30_000);

  // BUG: scaffold/generators-impl.ts generateCapabilityImpl (~lines 221, 249, 257, 265,
  // 292) casts the typed `<Cap>Input` interface with `input as Record<string, unknown>`.
  // When the Input interface has required non-`unknown` fields the types do not
  // overlap, so tsc reports TS2352 and a freshly generated app does not compile.
  it.fails('type-checks without errors', async () => {
    await initAndBuild();
    expect(await typecheckApp(dir)).toEqual([]);
  }, 30_000);
});

describe('implement-mode handlers for every operation kind', () => {
  function cap(name: string, entities: string[] = ['post']): CapabilitySpec {
    return {
      name,
      description: name,
      module: 'content',
      entities,
      input: [
        { name: 'id', type: 'string', required: true },
        { name: 'title', type: 'string', required: true },
      ],
      output: [{ name: 'id', type: 'string', required: true }],
      policies: [],
      invariants: [],
    };
  }

  const specs: SystemSpecs = {
    entities: ['post', 'post_tag'].map((name) => ({
      name,
      description: name,
      module: 'content',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'title', type: 'string', required: true },
        { name: 'status', type: 'string', required: false },
      ],
    })),
    capabilities: [
      cap('create_post'),
      cap('get_post'),
      { ...cap('list_posts'), input: [] },
      cap('update_post'),
      cap('delete_post'),
      cap('publish_post'),
      cap('tag_post', ['post', 'post_tag']),
      cap('untag_post', ['post', 'post_tag']),
    ],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
  };

  async function writeApp(): Promise<void> {
    const files = [
      ...scaffoldSpecs(specs, { implement: true }).files.map((f) => ({ path: join('app', f.path), content: f.content })),
      ...compileCapabilities(specs).files.map((f) => ({ path: join('app', 'generated', f.path), content: f.content })),
      { path: join('app', 'server.ts'), content: generateServerEntry(specs).content },
    ];
    for (const file of files) {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, 'utf-8');
    }
  }

  it('currently fails tsc in the read, update, delete, status and association handlers', async () => {
    await writeApp();
    expect(await typecheckApp(dir)).toEqual([
      // TS2352: `input as Record<string, unknown>` (see above)
      'app/capabilities/delete_post.ts:43 TS2352',
      'app/capabilities/get_post.ts:43 TS2352',
      'app/capabilities/publish_post.ts:43 TS2352',
      // TS2304: `PostTag` is used but only the primary entity type `Post` is imported
      'app/capabilities/tag_post.ts:42 TS2304',
      'app/capabilities/tag_post.ts:43 TS2304',
      'app/capabilities/untag_post.ts:42 TS2304',
      'app/capabilities/untag_post.ts:43 TS2352',
      'app/capabilities/update_post.ts:43 TS2352',
    ]);
  }, 30_000);

  // BUG: (1) the `input as Record<string, unknown>` casts above; (2) generators-impl.ts
  // generateCapabilityImpl (~line 174) imports only the primary entity type, but the
  // associate/dissociate bodies (~lines 278-292) use the second entity's type
  // (e.g. `PostTag`), giving TS2304 "Cannot find name".
  it.fails('type-checks without errors', async () => {
    await writeApp();
    expect(await typecheckApp(dir)).toEqual([]);
  }, 30_000);
});
