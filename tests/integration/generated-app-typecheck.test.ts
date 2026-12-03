/**
 * Type-checks generated implement-mode applications with the TypeScript
 * compiler API, resolving `@sysmara/core` to this package's source.
 *
 * Generated code is a contract with users' repos: a freshly generated app
 * must compile under the tsconfig that `sysmara init` writes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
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
import { generateTsconfig } from '../../src/generators/tsconfig.js';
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
 * The compiler options of the tsconfig `sysmara init` writes (generators/tsconfig.ts),
 * read from the generator itself so this harness cannot drift from it.
 */
function generatedCompilerOptions(projectDir: string): ts.CompilerOptions {
  const tsconfig = JSON.parse(generateTsconfig().content) as { compilerOptions: unknown };
  const { options, errors } = ts.convertCompilerOptionsFromJson(tsconfig.compilerOptions, projectDir);
  if (errors.length > 0) {
    throw new Error(`generated tsconfig has invalid compiler options: ${errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, ' ')).join('; ')}`);
  }
  return options;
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
    ...generatedCompilerOptions(projectDir),
    // `@sysmara/core` resolves to this repo's source (below), which lies outside the
    // app's rootDir; a real app resolves it to node_modules declarations instead.
    rootDir: undefined,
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
    await commandBuild(dir, resolveConfig(join(dir, 'sysmara.config.yaml')), true, { implement: true });
  }

  it('type-checks without errors', async () => {
    await initAndBuild();
    expect(await typecheckApp(dir)).toEqual([]);
  }, 30_000);

  it('`tsc -p tsconfig.json` emits the server at the path the start/dev scripts run', async () => {
    await initAndBuild();
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf-8')) as {
      scripts: Record<string, string>;
    };
    const startScript = pkg.scripts['start'] ?? '';
    const devScript = pkg.scripts['dev'] ?? '';
    const entry = /\bnode (?:--\S+ )*(\S+\.js)\b/.exec(startScript)?.[1];
    expect(entry).toBeDefined();
    expect(devScript).toContain(`node --watch ${entry ?? ''}`);
    expect(pkg.scripts['build']).toContain('tsc -p tsconfig.json');

    // Equivalent of the generated `tsc -p tsconfig.json`: the project's own tsconfig,
    // with @sysmara/core mapped to this repo's source (the temp project has no
    // node_modules). Only files inside the project are written to disk.
    const raw = ts.readConfigFile(join(dir, 'tsconfig.json'), (f) => ts.sys.readFile(f));
    expect(raw.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, dir);
    expect(parsed.errors).toEqual([]);
    expect(parsed.fileNames.some((f) => f.endsWith('.test.ts'))).toBe(false);
    const program = ts.createProgram(parsed.fileNames, {
      ...parsed.options,
      baseUrl: dir,
      paths: { '@sysmara/core': [CORE_ENTRY] },
      typeRoots: TYPE_ROOTS,
      types: ['node'],
    });
    const appDir = join(dir, 'app');
    const written: string[] = [];
    const emitted = program.emit(undefined, (fileName, text) => {
      if (!resolve(fileName).startsWith(join(dir, 'dist'))) return;
      written.push(fileName);
      ts.sys.writeFile(fileName, text);
    });
    const errors = [...ts.getPreEmitDiagnostics(program), ...emitted.diagnostics]
      // TS6059: core sources mapped via `paths` sit outside rootDir; a real install
      // resolves @sysmara/core to node_modules declarations instead.
      .filter((d) => d.file?.fileName.startsWith(appDir) && d.code !== 6059)
      .map((d) => `TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
    expect(errors).toEqual([]);
    expect(written.length).toBeGreaterThan(0);
    expect(emitted.emitSkipped).toBe(false);
    await expect(access(join(dir, entry ?? 'missing.js'))).resolves.toBeUndefined();
    const js = await readFile(join(dir, entry ?? 'missing.js'), 'utf-8');
    expect(js).toContain("from '@sysmara/core'");
    // Bootstrap only: routes and handlers come from the generated zone
    expect(js).toContain("from './generated/handlers-index.js'");
    expect(js).not.toContain('./capabilities/');
    // The emitted entry is valid JavaScript for the running Node (syntax check only).
    expect(() => execFileSync(process.execPath, ['--check', join(dir, entry ?? 'missing.js')])).not.toThrow();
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
      // custom: a 501 TODO stub
      cap('rebuild_post_index'),
      // an explicit route whose id parameter is not :id
      { ...cap('show_post'), operation: 'read', route: { method: 'GET', path: '/posts/:post_id/show' } },
    ],
    policies: [],
    invariants: [],
    // A module so the implement-mode service class is generated (and type-checked) too
    modules: [{
      name: 'content',
      description: 'content',
      entities: ['post', 'post_tag'],
      capabilities: [
        'create_post', 'get_post', 'list_posts', 'update_post', 'delete_post',
        'publish_post', 'tag_post', 'untag_post', 'rebuild_post_index', 'show_post',
      ],
      allowedDependencies: [],
      forbiddenDependencies: [],
    }],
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

  it('type-checks without errors', async () => {
    await writeApp();
    expect(await typecheckApp(dir)).toEqual([]);
  }, 30_000);
});

describe('implement-mode handlers with names that need quoting', () => {
  const specs: SystemSpecs = {
    entities: [{
      name: 'ticket',
      description: 'ticket',
      module: 'support',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'review-state', type: 'string', required: false },
        { name: 'due-date', type: 'string', required: true },
      ],
    }],
    capabilities: [
      {
        name: 'create_ticket', description: 'c', module: 'support', entities: ['ticket'],
        input: [{ name: 'due-date', type: 'string', required: true }],
        output: [], policies: [], invariants: [],
      },
      {
        name: 'close_ticket', description: 't', module: 'support', entities: ['ticket'],
        input: [{ name: 'id', type: 'string', required: true }],
        output: [], policies: [], invariants: [],
        transition: { field: 'review-state', to: "won't_fix" },
      },
    ],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
  };

  it('a dashed field name and a quote in transition.to compile', async () => {
    const files = [
      ...scaffoldSpecs(specs, { implement: true }).files.map((f) => ({ path: join('app', f.path), content: f.content })),
      ...compileCapabilities(specs).files.map((f) => ({ path: join('app', 'generated', f.path), content: f.content })),
    ];
    for (const file of files) {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, 'utf-8');
    }
    expect(await typecheckApp(dir)).toEqual([]);
    // Spec values live in the generated wiring; the handlers only read it
    const close = await readFile(join(dir, 'app', 'generated', 'wiring', 'capabilities', 'close_ticket.ts'), 'utf-8');
    expect(close).toContain(`"transition": {\n    "field": "review-state",\n    "to": "won't_fix",\n  },`);
    const create = await readFile(join(dir, 'app', 'generated', 'wiring', 'capabilities', 'create_ticket.ts'), 'utf-8');
    expect(create).toContain(`"requiredInputs": [\n    "due-date",\n  ],`);
    const handler = await readFile(join(dir, 'app', 'capabilities', 'create_ticket.ts'), 'utf-8');
    expect(handler).toContain('validateRequiredInputs(wiring.requiredInputs, input);');
  }, 30_000);
});
