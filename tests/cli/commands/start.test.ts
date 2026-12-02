/**
 * `sysmara start` enforces capability policies, and authorizes exactly like an
 * implement-mode generated app (scaffolded handlers + policies) for the same specs.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { commandStart } from '../../../src/cli/commands/start.js';
import { scaffoldSpecs } from '../../../src/scaffold/scaffolder.js';
import { SysmaraORM } from '../../../src/database/adapters/sysmara-orm/orm.js';
import { SysmaraError } from '../../../src/runtime/errors.js';
import type { SysmaraServer } from '../../../src/runtime/server.js';
import type { HandlerContext, SysmaraConfig, SystemSpecs } from '../../../src/types/index.js';

const CORE_ENTRY = resolve(import.meta.dirname, '../../../src/index.ts');

function makeSpecs(): SystemSpecs {
  const base = { module: 'content', input: [], output: [], invariants: [] };
  return {
    entities: [
      {
        name: 'post',
        description: 'A post',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: false },
          { name: 'status', type: 'string', required: false },
        ],
      },
    ],
    capabilities: [
      { ...base, name: 'create_post', description: 'Create', entities: ['post'], policies: ['editors_can_write'] },
      { ...base, name: 'get_post', description: 'Read', entities: ['post'], policies: [] },
      { ...base, name: 'list_posts', description: 'List', entities: ['post'], policies: ['members_read', 'editors_can_write'] },
      { ...base, name: 'publish_post', description: 'Publish', entities: ['post'], policies: ['editors_can_write', 'banned_blocked'] },
      { ...base, name: 'delete_post', description: 'Delete', entities: ['post'], policies: ['banned_blocked'] },
    ],
    policies: [
      {
        name: 'editors_can_write',
        description: 'Editors can write',
        actor: 'editor',
        capabilities: ['create_post', 'list_posts', 'publish_post'],
        conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'editor' }],
        effect: 'allow',
      },
      {
        name: 'members_read',
        description: 'Members can read',
        actor: 'member',
        capabilities: ['list_posts'],
        conditions: [{ field: 'actor.role', operator: 'in', value: ['member'] }],
        effect: 'allow',
      },
      {
        name: 'banned_blocked',
        description: 'Banned actors are blocked',
        actor: 'any',
        capabilities: ['publish_post', 'delete_post'],
        conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'banned' }],
        effect: 'deny',
      },
    ],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
  };
}

function makeConfig(): SysmaraConfig {
  return {
    name: 'start-policies',
    version: '0.0.0',
    specDir: 'system',
    appDir: 'app',
    frameworkDir: '.framework',
    generatedDir: 'app/generated',
    port: 0,
    host: '127.0.0.1',
    logLevel: 'error',
    database: { adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' },
  };
}

/** [capability, method, path, roles, expected status] */
type Case = [string, string, string, string, number];

const CASES: Case[] = [
  ['create_post', 'POST', '/posts', 'member', 403],
  ['create_post', 'POST', '/posts', 'editor', 200],
  ['get_post', 'GET', '/posts/p1', '', 200],
  ['list_posts', 'GET', '/posts', '', 403],
  ['list_posts', 'GET', '/posts', 'member', 200],
  ['list_posts', 'GET', '/posts', 'editor', 200],
  ['publish_post', 'PATCH', '/posts/p1/publish', 'editor,banned', 403],
  ['publish_post', 'PATCH', '/posts/p1/publish', 'member', 403],
  ['publish_post', 'PATCH', '/posts/p1/publish', 'editor', 200],
  ['delete_post', 'DELETE', '/posts/p1', 'banned', 403],
  ['delete_post', 'DELETE', '/posts/p1', 'member', 200],
];

const specs = makeSpecs();
let dir: string;
let server: SysmaraServer;
let baseUrl: string;
/** handle<Pascal> exports of the generated implement-mode capability handlers. */
const generated = new Map<string, (ctx: HandlerContext) => Promise<unknown>>();
let generatedOrm: SysmaraORM;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sysmara-start-'));
  await mkdir(join(dir, 'system'));
  // YAML is a superset of JSON, so JSON arrays are valid spec files.
  for (const key of ['entities', 'capabilities', 'policies'] as const) {
    await writeFile(join(dir, 'system', `${key}.yaml`), JSON.stringify(specs[key]));
  }
  vi.spyOn(console, 'log').mockImplementation(() => {});
  server = await commandStart(dir, makeConfig());
  const addr = server.getAddress();
  if (!addr) throw new Error('server not listening');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  // Materialise the implement-mode app for the same specs and load its handlers.
  const appDir = join(dir, 'app');
  for (const file of scaffoldSpecs(specs, { implement: true }).files) {
    if (!file.path.startsWith('capabilities/') && !file.path.startsWith('policies/')) continue;
    const target = join(appDir, file.path);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, file.content.replaceAll("'@sysmara/core'", `'${CORE_ENTRY}'`));
  }
  generatedOrm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
  await generatedOrm.connect();
  await generatedOrm.applySchema();
  for (const cap of specs.capabilities) {
    const mod = (await import(join(appDir, 'capabilities', `${cap.name}.ts`))) as Record<string, unknown>;
    const pascal = cap.name.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
    const handler = mod[`handle${pascal}`];
    const setOrm = mod.setOrm;
    if (typeof handler !== 'function' || typeof setOrm !== 'function') throw new Error(`bad module for ${cap.name}`);
    setOrm(generatedOrm);
    generated.set(cap.name, handler as (ctx: HandlerContext) => Promise<unknown>);
  }
});

afterAll(async () => {
  await server.stop();
  await generatedOrm.disconnect();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** Ensures post p1 exists (some cases delete it). */
async function seed(): Promise<void> {
  const res = await fetch(`${baseUrl}/posts/p1`);
  if (res.status === 404) {
    const created = await fetch(`${baseUrl}/posts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-actor-roles': 'editor' },
      body: JSON.stringify({ id: 'p1', title: 'Hello', status: 'draft' }),
    });
    expect(created.status).toBe(200);
  }
  const posts = generatedOrm.repository<Record<string, unknown>>('post', 'create_post');
  if ((await posts.findById('p1')) === null) await posts.create({ id: 'p1', title: 'Hello', status: 'draft' });
}

async function callStart([, method, path, roles]: Case): Promise<number> {
  const headers: Record<string, string> = { 'x-actor-id': 'u1', 'content-type': 'application/json' };
  if (roles) headers['x-actor-roles'] = roles;
  const body = method === 'POST' ? JSON.stringify({ title: 'New' }) : method === 'PATCH' ? '{}' : undefined;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, ...(body ? { body } : {}) });
  return res.status;
}

async function callGenerated([name, method, path, roles]: Case): Promise<number> {
  const handler = generated.get(name);
  if (!handler) throw new Error(`no generated handler for ${name}`);
  const id = /\/posts\/(\w+)/.exec(path)?.[1];
  const ctx: HandlerContext = {
    params: id ? { id } : {},
    query: {},
    body: method === 'POST' ? { title: 'New' } : method === 'PATCH' ? {} : null,
    actor: { id: 'u1', roles: roles ? roles.split(',') : [], attributes: {} },
    capability: name,
    request: { method, path },
  };
  try {
    await handler(ctx);
    return 200;
  } catch (err) {
    if (err instanceof SysmaraError) return err.statusCode;
    throw err;
  }
}

describe('sysmara start policy enforcement', () => {
  it.each(CASES)('%s %s %s as [%s] → %i', async (...testCase) => {
    await seed();
    const res = await callStart(testCase);
    expect(res).toBe(testCase[4]);
  });

  it('returns the FORBIDDEN error shape naming the violated policy', async () => {
    const res = await fetch(`${baseUrl}/posts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-actor-roles': 'member' },
      body: JSON.stringify({ title: 'x' }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string; message: string; capability: string } };
    expect(body.error).toEqual({
      code: 'FORBIDDEN',
      message: 'Policy violation: editors_can_write',
      capability: 'create_post',
    });
  });
});

describe('sysmara start matches the generated implement-mode app', () => {
  it.each(CASES)('%s %s %s as [%s] authorizes identically', async (...testCase) => {
    await seed();
    const generatedStatus = await callGenerated(testCase);
    await seed();
    const startStatus = await callStart(testCase);
    expect(startStatus).toBe(generatedStatus);
    expect(startStatus).toBe(testCase[4]);
  });
});
