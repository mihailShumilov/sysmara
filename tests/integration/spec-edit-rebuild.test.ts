/**
 * Spec edits reach a generated app through `sysmara build` alone: the
 * scaffolded editable files (handlers, policies, server.ts) are never
 * rewritten, yet a changed policy is enforced, a new capability is registered
 * and served, and a new input is written — because all spec-derived data
 * lives in the regenerated wiring (app/generated/wiring, handlers-index.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { commandInit } from '../../src/cli/commands/init.js';
import { commandBuild } from '../../src/cli/commands/build.js';
import { resolveConfig } from '../../src/runtime/config.js';
import { SysmaraServer } from '../../src/runtime/server.js';
import { headerActorExtractor } from '../../src/runtime/auto-handlers.js';
import type { RegisteredCapabilityRoute } from '../../src/runtime/auto-handlers.js';
import { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import { parseSpecDirectory } from '../../src/spec/parser.js';
import { pointAtCoreSource } from '../helpers/generated-app.js';
import { must } from '../helpers/assert.js';

let project: string;
const scratch: string[] = [];
const running: Array<{ server: SysmaraServer; orm: SysmaraORM }> = [];

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'sysmara-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${String(code)})`);
  }) as typeof process.exit);
  syncBuiltinESMExports();
});

afterEach(async () => {
  for (const { server, orm } of running.splice(0)) {
    await server.stop();
    await orm.disconnect();
  }
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await Promise.all([project, ...scratch.splice(0)].map((d) => rm(d, { recursive: true, force: true })));
});

async function build(): Promise<void> {
  await commandBuild(project, resolveConfig(join(project, 'sysmara.config.yaml')), true, { implement: true });
}

/** Every file under app/ outside the generated zone and the database schema, by relative path. */
async function editableFiles(): Promise<Map<string, string>> {
  const appDir = join(project, 'app');
  const files = new Map<string, string>();
  for (const entry of await readdir(appDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(appDir, join(entry.parentPath, entry.name));
    if (path.startsWith('generated') || path.startsWith('database')) continue;
    files.set(path, await readFile(join(appDir, path), 'utf-8'));
  }
  return files;
}

/**
 * Starts the generated app the way its server.ts does — registerCapabilities
 * from app/generated/handlers-index.ts — on a copy of app/ whose
 * `@sysmara/core` imports point at this repo (the project has no node_modules).
 */
async function serve(): Promise<{ url: string; routes: RegisteredCapabilityRoute[] }> {
  const copy = await mkdtemp(join(tmpdir(), 'sysmara-run-'));
  scratch.push(copy);
  const appDir = join(project, 'app');
  for (const entry of await readdir(appDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    const path = relative(appDir, join(entry.parentPath, entry.name));
    await mkdir(dirname(join(copy, path)), { recursive: true });
    await writeFile(join(copy, path), pointAtCoreSource(await readFile(join(appDir, path), 'utf-8')));
  }
  const server = await readFile(join(appDir, 'server.ts'), 'utf-8');
  expect(server).toContain("import { registerCapabilities } from './generated/handlers-index.js';");

  const specs = must((await parseSpecDirectory(join(project, 'system'))).specs, 'specs');
  const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
  await orm.connect();
  await orm.applySchema();
  const registry = (await import(join(copy, 'generated', 'handlers-index.ts'))) as {
    registerCapabilities(server: SysmaraServer, orm: SysmaraORM): RegisteredCapabilityRoute[];
  };
  const app = new SysmaraServer({ port: 0, host: '127.0.0.1', actorExtractor: headerActorExtractor });
  const routes = registry.registerCapabilities(app, orm);
  await app.start();
  running.push({ server: app, orm });
  const address = must(app.getAddress(), 'address');
  return { url: `http://127.0.0.1:${address.port}`, routes };
}

async function request(url: string, method: string, path: string, roles: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-actor-id': 'u1', 'x-actor-roles': roles },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: await res.json() };
}

async function editSpec(file: string, edit: (yaml: string) => string): Promise<void> {
  const path = join(project, 'system', file);
  const before = await readFile(path, 'utf-8');
  const after = edit(before);
  expect(after, `${file} edit did not apply`).not.toBe(before);
  await writeFile(path, after);
}

describe('spec edits reach a generated app on rebuild without touching editable files', () => {
  it('a changed policy, a new capability and a new input all take effect', async () => {
    await commandInit(project, { db: 'sqlite', orm: 'sysmara-orm' });
    await build();
    const editable = await editableFiles();
    expect([...editable.keys()]).toContain('capabilities/create_user.ts');
    expect([...editable.keys()]).toContain('policies/user_creation_policy.ts');
    expect([...editable.keys()]).toContain('server.ts');

    // Before: only admins may create users, `bio` is not a field, there is no list route
    const before = await serve();
    expect(before.routes.map((r) => r.capability)).toEqual(['create_user', 'get_user']);
    expect((await request(before.url, 'POST', '/users', 'admin', { email: 'a@x.io', name: 'A' })).status).toBe(200);
    expect((await request(before.url, 'POST', '/users', 'editor', { email: 'b@x.io', name: 'B' })).status).toBe(403);
    expect((await request(before.url, 'POST', '/users', 'admin', { email: 'c@x.io', name: 'C', bio: 'hi' })).status).toBe(400);
    // /users exists (POST) but has no GET yet
    expect((await request(before.url, 'GET', '/users', 'admin')).status).toBe(405);

    // 1. Policy: editors instead of admins (has_role)
    await editSpec('policies.yaml', (y) => y.replace(
      '      - field: actor.role\n        operator: in\n        value:\n          - admin\n',
      '      - field: actor.roles\n        operator: has_role\n        value: editor\n',
    ));
    // 2. A new optional entity field, accepted as a create_user input
    await editSpec('entities.yaml', (y) => y.replace(
      '      - name: created_at\n',
      '      - name: bio\n        type: string\n        required: false\n      - name: created_at\n',
    ));
    await editSpec('capabilities.yaml', (y) => y.replace(
      '      - name: role\n        type: string\n        required: false\n',
      '      - name: role\n        type: string\n        required: false\n      - name: bio\n        type: string\n        required: false\n',
    ) + `
  - name: list_users
    description: Lists users
    module: users
    entities:
      - user
    input: []
    output: []
    policies: []
    invariants: []
`);
    await editSpec('modules.yaml', (y) => y.replace('      - get_user\n', '      - get_user\n      - list_users\n'));
    await build();

    // Editable files are untouched; the new capability got a handler stub
    const after = await editableFiles();
    for (const [path, content] of editable) {
      expect(after.get(path), path).toBe(content);
    }
    expect(after.get('capabilities/list_users.ts')).toContain("import { wiring } from '../generated/wiring/capabilities/list_users.js';");

    const served = await serve();
    // 3. The new capability is registered and served, without regenerating server.ts
    expect(served.routes.map((r) => `${r.method} ${r.path} ${r.capability}`)).toEqual([
      'POST /users create_user',
      'GET /users/:id get_user',
      'GET /users list_users',
    ]);
    // 1. The edited policy is enforced
    expect((await request(served.url, 'POST', '/users', 'admin', { email: 'a@x.io', name: 'A' })).status).toBe(403);
    const created = await request(served.url, 'POST', '/users', 'editor', { id: 'u-1', email: 'b@x.io', name: 'B', bio: 'hello' });
    // 2. The new input is written
    expect(created.status).toBe(200);
    expect(created.json).toMatchObject({ email: 'b@x.io', bio: 'hello' });
    const listed = await request(served.url, 'GET', '/users', '');
    expect(listed.status).toBe(200);
    expect(listed.json).toMatchObject({ count: 1, items: [{ email: 'b@x.io', bio: 'hello' }] });
  }, 60_000);

  it('an invariant added to a capability is checked before the write, without regenerating the handler', async () => {
    await commandInit(project, { db: 'sqlite', orm: 'sysmara-orm' });
    await build();
    const editable = await editableFiles();
    expect(editable.get('capabilities/create_user.ts')).toContain("import { checkInvariants } from '../generated/invariants-index.js';");

    const before = await serve();
    expect((await request(before.url, 'POST', '/users', 'admin', { id: 'u-0', email: 'a@x.io', name: '' })).status).toBe(200);

    await editSpec('invariants.yaml', (y) => `${y}  - name: name_must_not_be_empty
    description: A user's display name must not be empty
    entity: user
    rule: name must not be empty
    severity: error
    enforcement: runtime
`);
    await editSpec('capabilities.yaml', (y) => y.replace(
      '    invariants:\n      - email_must_be_unique\n    idempotent: false\n',
      '    invariants:\n      - email_must_be_unique\n      - name_must_not_be_empty\n    idempotent: false\n',
    ));
    await build();

    // The handler is untouched; the new invariant got an editable validator and a registry entry
    const after = await editableFiles();
    for (const [path, content] of editable) {
      expect(after.get(path), path).toBe(content);
    }
    expect(after.get('invariants/name_must_not_be_empty.ts')).toContain('export function validateNameMustNotBeEmpty');
    expect(await readFile(join(project, 'app', 'generated', 'invariants-index.ts'), 'utf-8')).toContain(
      "import { validateNameMustNotBeEmpty as i_name_must_not_be_empty } from '../invariants/name_must_not_be_empty.js';",
    );

    const served = await serve();
    const rejected = await request(served.url, 'POST', '/users', 'admin', { id: 'u-1', email: 'b@x.io', name: '' });
    expect(rejected.status).toBe(422);
    expect(rejected.json).toMatchObject({ error: { code: 'INVARIANT_VIOLATION', details: { invariant: 'name_must_not_be_empty' } } });
    // Checked before the write: nothing was stored
    expect((await request(served.url, 'GET', '/users/u-1', 'admin')).status).toBe(404);
    expect((await request(served.url, 'POST', '/users', 'admin', { id: 'u-2', email: 'c@x.io', name: 'C' })).status).toBe(200);
  }, 60_000);
});
