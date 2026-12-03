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
import { constraintViolationError } from '../../../src/runtime/constraint-errors.js';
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
          { name: 'status', type: 'string', required: true },
          { name: 'author_id', type: 'string', required: false },
          { name: 'pinned', type: 'boolean', required: false },
        ],
      },
      {
        name: 'post_tag',
        description: 'A tag on a post',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'post_id', type: 'string', required: false },
          { name: 'tag_id', type: 'string', required: false },
          // Not a tag_post input: a client must not be able to set it
          { name: 'approved_by', type: 'string', required: false },
        ],
      },
      {
        name: 'comment',
        description: 'A comment',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'body', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
          { name: 'kind', type: 'string', required: true },
        ],
      },
    ],
    capabilities: [
      {
        ...base, name: 'create_post', description: 'Create', entities: ['post'], policies: ['editors_can_write'],
        // status is an optional input but a required entity field: omitted → default
        input: [
          { name: 'id', type: 'string', required: false },
          { name: 'title', type: 'string', required: false },
          { name: 'status', type: 'string', required: false },
          { name: 'author_id', type: 'string', required: false },
        ],
      },
      { ...base, name: 'get_post', description: 'Read', entities: ['post'], policies: [] },
      {
        ...base, name: 'list_posts', description: 'List', entities: ['post'], policies: ['members_read', 'editors_can_write'],
        // Only status is a filter: other columns (author_id) cannot be probed through the query string
        input: [{ name: 'status', type: 'string', required: false }],
      },
      { ...base, name: 'publish_post', description: 'Publish', entities: ['post'], policies: ['editors_can_write', 'banned_blocked'] },
      { ...base, name: 'delete_post', description: 'Delete', entities: ['post'], policies: ['banned_blocked'] },
      {
        ...base, name: 'update_post', description: 'Update', entities: ['post'], policies: ['owner_can_edit', 'admins_can_edit', 'locked_frozen'],
        // Only title is editable: author_id (read by is_owner) and status are not declared inputs
        input: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: false },
        ],
      },
      { ...base, name: 'archive_post', description: 'Archive', entities: ['post'], policies: ['author_archives'] },
      {
        ...base, name: 'view_post', description: 'Read unless hidden', entities: ['post'], policies: ['hidden_posts_invisible'],
        operation: 'read', route: { method: 'GET', path: '/posts/:id/view' },
      },
      {
        ...base, name: 'tag_post', description: 'Tag', entities: ['post', 'post_tag'], policies: [],
        // post_id is declared too, but the owner FK always comes from the route :id
        input: [
          { name: 'id', type: 'string', required: false },
          { name: 'post_id', type: 'string', required: false },
          { name: 'tag_id', type: 'string', required: false },
        ],
      },
      { ...base, name: 'untag_post', description: 'Untag', entities: ['post', 'post_tag'], policies: [] },
      { ...base, name: 'get_post_tag', description: 'Read a tag link', entities: ['post_tag'], policies: [] },
      {
        ...base, name: 'create_comment', description: 'Comment', entities: ['comment'], policies: [],
        // status is a required input AND a required entity field with a default: it must not be defaulted
        input: [
          { name: 'id', type: 'string', required: false },
          { name: 'body', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
        ],
      },
      { ...base, name: 'get_comment', description: 'Read a comment', entities: ['comment'], policies: [] },
      {
        ...base, name: 'pin_post_flag', description: 'Pin (boolean)', entities: ['post'], policies: ['pinned_frozen'],
        operation: 'update', route: { method: 'PUT', path: '/posts/:id/pin' },
        input: [{ name: 'pinned', type: 'boolean', required: false }],
      },
      {
        ...base, name: 'review_post', description: 'Authors cannot review their own posts', entities: ['post'], policies: ['not_own_post'],
        operation: 'read', route: { method: 'GET', path: '/posts/:id/review' },
      },
      // Explicit routes whose id parameter is not named :id
      {
        ...base, name: 'show_post', description: 'Read by :post_id', entities: ['post'], policies: ['author_archives'],
        operation: 'read', route: { method: 'GET', path: '/posts/:post_id/show' },
      },
      {
        ...base, name: 'attach_tag_to_post', description: 'Associate by :post_id', entities: ['post', 'post_tag'], policies: [],
        operation: 'associate', route: { method: 'POST', path: '/posts/:post_id/attach' },
        input: [{ name: 'id', type: 'string', required: false }, { name: 'tag_id', type: 'string', required: false }],
      },
      {
        ...base, name: 'detach_tag_from_post', description: 'Dissociate by :post_id', entities: ['post', 'post_tag'], policies: [],
        operation: 'dissociate', route: { method: 'POST', path: '/posts/:post_id/detach' },
      },
      // Custom: no verb rule and no declared operation → 501 until implemented
      { ...base, name: 'rebuild_post_index', description: 'Custom', entities: ['post'], policies: [] },
      {
        ...base, name: 'get_post_title', description: 'Read a title', entities: ['post'], policies: [],
        operation: 'read', route: { method: 'GET', path: '/posts/:id/title' },
        output: [{ name: 'id', type: 'string', required: true }, { name: 'title', type: 'string', required: false }],
      },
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
      {
        name: 'owner_can_edit',
        description: 'Authors edit their own posts',
        actor: 'author',
        capabilities: ['update_post'],
        conditions: [{ field: 'actor.id', operator: 'is_owner', value: 'resource.author_id' }],
        effect: 'allow',
      },
      {
        name: 'admins_can_edit',
        description: 'Admins edit any post',
        actor: 'admin',
        capabilities: ['update_post'],
        conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'admin' }],
        effect: 'allow',
      },
      {
        name: 'locked_frozen',
        description: 'Locked posts cannot be edited, even by their author or an admin',
        actor: 'any',
        capabilities: ['update_post'],
        conditions: [{ field: 'resource.status', operator: 'eq', value: 'locked' }],
        effect: 'deny',
      },
      {
        name: 'author_archives',
        description: 'Only the author archives (bare owner field)',
        actor: 'author',
        capabilities: ['archive_post'],
        conditions: [{ field: 'actor.id', operator: 'is_owner', value: 'author_id' }],
        effect: 'allow',
      },
      {
        name: 'not_own_post',
        description: 'Deny when the actor is in the referenced author list (in resolves references)',
        actor: 'any',
        capabilities: ['review_post'],
        conditions: [{ field: 'actor.id', operator: 'in', value: ['resource.author_id'] }],
        effect: 'deny',
      },
      {
        name: 'pinned_frozen',
        description: 'Pinned posts cannot be re-pinned (deny on a boolean column)',
        actor: 'any',
        capabilities: ['pin_post_flag'],
        conditions: [{ field: 'resource.pinned', operator: 'eq', value: 'true' }],
        effect: 'deny',
      },
      {
        name: 'hidden_posts_invisible',
        description: 'Hidden posts cannot be read',
        actor: 'any',
        capabilities: ['view_post'],
        conditions: [{ field: 'resource.status', operator: 'eq', value: 'hidden' }],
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

/** [capability, method, path, roles, expected status, actor id (default u1)] */
type Case = [string, string, string, string, number, string?];

const CASES: Case[] = ([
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
  // resource.* conditions see the loaded record (p1/p4: author u1, draft; p2: author u1, locked; p3: hidden)
  ['update_post', 'PUT', '/posts/p1', '', 200, 'u1'],
  ['update_post', 'PUT', '/posts/p1', '', 403, 'u2'],
  ['update_post', 'PUT', '/posts/p1', 'admin', 200, 'u2'],
  ['update_post', 'PUT', '/posts/p2', '', 403, 'u1'],
  ['update_post', 'PUT', '/posts/p2', 'admin', 403, 'u2'],
  ['update_post', 'PUT', '/posts/ghost', '', 403, 'u2'],
  ['update_post', 'PUT', '/posts/ghost', 'admin', 404, 'u2'],
  ['archive_post', 'PATCH', '/posts/p4/archive', '', 200, 'u1'],
  ['archive_post', 'PATCH', '/posts/p4/archive', '', 403, 'u2'],
  ['view_post', 'GET', '/posts/p1/view', '', 200],
  ['view_post', 'GET', '/posts/p3/view', '', 403],
  ['view_post', 'GET', '/posts/ghost/view', '', 404],
  // `in` resolves its reference values (resource.author_id of p1 is u1)
  ['review_post', 'GET', '/posts/p1/review', '', 403, 'u1'],
  ['review_post', 'GET', '/posts/p1/review', '', 200, 'u2'],
] satisfies Case[]).map(([name, method, path, roles, status, actorId]): Case => [name, method, path, roles, status, actorId ?? 'u1']);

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

const SEED: Record<string, unknown>[] = [
  { id: 'p1', title: 'Hello', status: 'draft', author_id: 'u1' },
  { id: 'p2', title: 'Frozen', status: 'locked', author_id: 'u1' },
  { id: 'p3', title: 'Secret', status: 'hidden', author_id: 'u1' },
  { id: 'p4', title: 'Old', status: 'draft', author_id: 'u1' },
];

/** Ensures the seed posts exist in both apps (some cases delete p1). */
async function seed(): Promise<void> {
  const posts = generatedOrm.repository<Record<string, unknown>>('post', 'create_post');
  for (const record of SEED) {
    const id = String(record.id);
    const res = await fetch(`${baseUrl}/posts/${id}`);
    if (res.status === 404) {
      const created = await fetch(`${baseUrl}/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-actor-roles': 'editor' },
        body: JSON.stringify(record),
      });
      expect(created.status).toBe(200);
    }
    if ((await posts.findById(id)) === null) await posts.create({ ...record });
  }
}

/** Request body each method sends (POST creates, PUT edits, PATCH transitions). */
function bodyFor(method: string): Record<string, unknown> | null {
  if (method === 'POST') return { title: 'New' };
  if (method === 'PUT') return { title: 'Edited' };
  if (method === 'PATCH') return {};
  return null;
}

async function callStart([, method, path, roles, , actorId = 'u1']: Case): Promise<number> {
  const headers: Record<string, string> = { 'x-actor-id': actorId, 'content-type': 'application/json' };
  if (roles) headers['x-actor-roles'] = roles;
  const body = bodyFor(method);
  const res = await fetch(`${baseUrl}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return res.status;
}

async function callGenerated([name, method, path, roles, , actorId = 'u1']: Case): Promise<number> {
  const handler = generated.get(name);
  if (!handler) throw new Error(`no generated handler for ${name}`);
  const id = /\/posts\/(\w+)/.exec(path)?.[1];
  const ctx: HandlerContext = {
    params: id ? { id } : {},
    query: {},
    body: bodyFor(method),
    actor: { id: actorId, roles: roles ? roles.split(',') : [], attributes: {} },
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
  it.each(CASES)('%s %s %s as [%s] → %i (actor %s)', async (...testCase) => {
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
  it.each(CASES)('%s %s %s as [%s] (status %i, actor %s) authorizes identically', async (...testCase) => {
    await seed();
    const generatedStatus = await callGenerated(testCase);
    await seed();
    const startStatus = await callStart(testCase);
    expect(startStatus).toBe(generatedStatus);
    expect(startStatus).toBe(testCase[4]);
  });
});

describe('auto-wired and generated handlers agree on data effects', () => {
  /** Runs one request against `sysmara start` (HTTP). */
  async function viaStart(method: string, path: string, body: Record<string, unknown>): Promise<number> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  }

  /** Runs one request against the generated handler. */
  async function viaGenerated(name: string, method: string, path: string, body: Record<string, unknown>): Promise<number> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    const id = /^\/\w+\/(\w+)/.exec(path)?.[1];
    try {
      await handler({
        params: id ? { id } : {},
        query: {},
        body,
        actor: { id: 'u1', roles: ['editor'], attributes: {} },
        capability: name,
        request: { method, path },
      });
      return 200;
    } catch (err) {
      // SysmaraServer maps database constraint errors the same way for generated apps.
      const known = err instanceof SysmaraError ? err : constraintViolationError(err);
      if (known) return known.statusCode;
      throw err;
    }
  }

  async function startRecord(path: string): Promise<Record<string, unknown> | null> {
    const res = await fetch(`${baseUrl}${path}`, { headers: { 'x-actor-roles': 'editor' } });
    return res.status === 200 ? ((await res.json()) as Record<string, unknown>) : null;
  }

  it('transitions set only the status field and ignore extra body fields', async () => {
    await seed();
    const body = { title: 'Sneaky', author_id: 'u9', status: 'draft' };
    expect(await viaGenerated('publish_post', 'PATCH', '/posts/p4/publish', body)).toBe(200);
    expect(await viaStart('PATCH', '/posts/p4/publish', body)).toBe(200);

    const gen = await generatedOrm.repository<Record<string, unknown>>('post', 'get_post').findById('p4');
    const started = await startRecord('/posts/p4');
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'p4', title: 'Old', author_id: 'u1', status: 'published' });
    }
  });

  it('dissociate deletes the association named by the body id, not the :id target', async () => {
    await seed();
    const link = { id: 'pt1', post_id: 'p1', tag_id: 't1' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', link)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', link)).toBe(200);
    // A post_tag row whose id equals the post id must survive: :id names the post.
    const decoy = { id: 'p1', post_id: 'p1', tag_id: 't2' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', decoy)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', decoy)).toBe(200);

    expect(await viaGenerated('untag_post', 'POST', '/posts/p1/untag', { id: 'pt1' })).toBe(200);
    expect(await viaStart('POST', '/posts/p1/untag', { id: 'pt1' })).toBe(200);

    const tags = generatedOrm.repository<Record<string, unknown>>('post_tag', 'get_post_tag');
    expect(await tags.findById('pt1')).toBeNull();
    expect(await tags.findById('p1')).not.toBeNull();
    expect(await startRecord('/post_tags/pt1')).toBeNull();
    expect(await startRecord('/post_tags/p1')).not.toBeNull();
  });

  it('create fills the default of a required entity field omitted as an optional input', async () => {
    expect(await viaGenerated('create_post', 'POST', '/posts', { id: 'p7', title: 'Defaults' })).toBe(200);
    expect(await viaStart('POST', '/posts', { id: 'p7', title: 'Defaults' })).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('post', 'get_post').findById('p7');
    const started = await startRecord('/posts/p7');
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'p7', title: 'Defaults', status: 'pending' });
    }
  });

  it('create without a required input is a 400 in both (defaults never fill required inputs)', async () => {
    expect(await viaGenerated('create_comment', 'POST', '/comments', { id: 'c1', status: 'open' })).toBe(400);
    expect(await viaStart('POST', '/comments', { id: 'c1', status: 'open' })).toBe(400);
    // status has an entity default ('pending'), but as a required input its absence is still a 400
    expect(await viaGenerated('create_comment', 'POST', '/comments', { id: 'c2', body: 'Hi' })).toBe(400);
    expect(await viaStart('POST', '/comments', { id: 'c2', body: 'Hi' })).toBe(400);
    const comments = generatedOrm.repository<Record<string, unknown>>('comment', 'create_comment');
    expect(await comments.findById('c1')).toBeNull();
    expect(await comments.findById('c2')).toBeNull();
  });

  it('create with no body at all is a 400 in both', async () => {
    const handler = generated.get('create_comment');
    if (!handler) throw new Error('no generated handler for create_comment');
    const ctx: HandlerContext = {
      params: {}, query: {}, body: null,
      actor: { id: 'u1', roles: [], attributes: {} },
      capability: 'create_comment',
      request: { method: 'POST', path: '/comments' },
    };
    await expect(handler(ctx)).rejects.toMatchObject({ statusCode: 400, message: 'Missing required field: body' });
    const res = await fetch(`${baseUrl}/comments`, { method: 'POST', headers: { 'x-actor-id': 'u1' } });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string; message: string } };
    expect(json.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Missing required field: body' });
  });

  it('create with all required inputs succeeds in both and defaults only the non-input fields', async () => {
    const body = { id: 'c3', body: 'Hi', status: 'open' };
    expect(await viaGenerated('create_comment', 'POST', '/comments', body)).toBe(200);
    expect(await viaStart('POST', '/comments', body)).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('comment', 'create_comment').findById('c3');
    const res = await fetch(`${baseUrl}/comments/c3`);
    const started = res.status === 200 ? ((await res.json()) as Record<string, unknown>) : null;
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'c3', body: 'Hi', status: 'open', kind: 'default' });
    }
  });

  it('update writes only declared inputs: an owner cannot reassign author_id (or status)', async () => {
    await seed();
    const before = await startRecord('/posts/p4');
    const body = { title: 'Mine', author_id: 'u2', status: 'sneaky' };
    expect(await viaGenerated('update_post', 'PUT', '/posts/p4', body)).toBe(200);
    expect(await viaStart('PUT', '/posts/p4', body)).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('post', 'get_post').findById('p4');
    const started = await startRecord('/posts/p4');
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'p4', title: 'Mine', author_id: 'u1' });
      expect(record?.status).toBe(before?.status);
    }
    // u1 is still the owner, and u2 still is not
    const asU2 = await fetch(`${baseUrl}/posts/p4`, {
      method: 'PUT',
      headers: { 'x-actor-id': 'u2', 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Stolen' }),
    });
    expect(asU2.status).toBe(403);
  });

  it('update whose body holds only undeclared columns is a 400 in both (nothing to set)', async () => {
    await seed();
    expect(await viaGenerated('update_post', 'PUT', '/posts/p4', { author_id: 'u2' })).toBe(400);
    expect(await viaStart('PUT', '/posts/p4', { author_id: 'u2' })).toBe(400);
  });

  it('create drops entity columns the capability does not declare as inputs', async () => {
    const body = { id: 'c9', body: 'Hi', status: 'open', kind: 'admin-only' };
    expect(await viaGenerated('create_comment', 'POST', '/comments', body)).toBe(200);
    expect(await viaStart('POST', '/comments', body)).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('comment', 'create_comment').findById('c9');
    const res = await fetch(`${baseUrl}/comments/c9`);
    const started = res.status === 200 ? ((await res.json()) as Record<string, unknown>) : null;
    for (const record of [gen, started]) {
      // kind is a required column with a spec default, but not a create_comment input
      expect(record).toMatchObject({ id: 'c9', body: 'Hi', status: 'open', kind: 'default' });
    }
  });

  it('associate writes only declared inputs and takes the owner FK from :id, not the body', async () => {
    await seed();
    // post_id names another post (p4) and approved_by is an undeclared link column
    const body = { id: 'pt20', post_id: 'p4', tag_id: 't20', approved_by: 'mallory' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', body)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', body)).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('post_tag', 'get_post_tag').findById('pt20');
    const started = await startRecord('/post_tags/pt20');
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'pt20', post_id: 'p1', tag_id: 't20' });
      expect(record?.approved_by ?? null).toBeNull();
    }
    // Clean up so later delete_post cases are not blocked by the foreign key
    expect(await viaGenerated('untag_post', 'POST', '/posts/p1/untag', { id: 'pt20' })).toBe(200);
    expect(await viaStart('POST', '/posts/p1/untag', { id: 'pt20' })).toBe(200);
  });

  it('associate without post_id in the body still links the :id post in both', async () => {
    await seed();
    const body = { id: 'pt21', tag_id: 't21' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p4/tag', body)).toBe(200);
    expect(await viaStart('POST', '/posts/p4/tag', body)).toBe(200);
    const gen = await generatedOrm.repository<Record<string, unknown>>('post_tag', 'get_post_tag').findById('pt21');
    const started = await startRecord('/post_tags/pt21');
    for (const record of [gen, started]) {
      expect(record).toMatchObject({ id: 'pt21', post_id: 'p4', tag_id: 't21' });
    }
    expect(await viaGenerated('untag_post', 'POST', '/posts/p4/untag', { id: 'pt21' })).toBe(200);
    expect(await viaStart('POST', '/posts/p4/untag', { id: 'pt21' })).toBe(200);
  });

  it("dissociate refuses a link row of another post with 404 in both and keeps it", async () => {
    await seed();
    const link = { id: 'pt40', tag_id: 't40' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', link)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', link)).toBe(200);
    // Authorized against p4, but pt40 links p1: nothing may be removed
    expect(await viaGenerated('untag_post', 'POST', '/posts/p4/untag', { id: 'pt40' })).toBe(404);
    expect(await viaStart('POST', '/posts/p4/untag', { id: 'pt40' })).toBe(404);
    expect(await generatedOrm.repository<Record<string, unknown>>('post_tag', 'get_post_tag').findById('pt40')).not.toBeNull();
    expect(await startRecord('/post_tags/pt40')).not.toBeNull();
    expect(await viaGenerated('untag_post', 'POST', '/posts/p1/untag', { id: 'pt40' })).toBe(200);
    expect(await viaStart('POST', '/posts/p1/untag', { id: 'pt40' })).toBe(200);
  });

  it('dissociate without a body id is a 400 in both', async () => {
    await seed();
    expect(await viaGenerated('untag_post', 'POST', '/posts/p1/untag', {})).toBe(400);
    expect(await viaStart('POST', '/posts/p1/untag', {})).toBe(400);
  });

  /** Runs one request against both apps and returns both response bodies. */
  async function bothResponses(
    name: string,
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<[unknown, unknown]> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    const id = /^\/\w+\/(\w+)/.exec(path)?.[1];
    const fromGenerated = await handler({
      params: id ? { id } : {},
      query: {},
      body,
      actor: { id: 'u1', roles: ['editor'], attributes: {} },
      capability: name,
      request: { method, path },
    });
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor', 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json: unknown = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(200);
    return [fromGenerated, json];
  }

  it('delete of a still-linked post is refused with 409 CONFLICT in both (foreign key)', async () => {
    await seed();
    const link = { id: 'pt5', post_id: 'p1', tag_id: 't5' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', link)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', link)).toBe(200);

    expect(await viaGenerated('delete_post', 'DELETE', '/posts/p1', {})).toBe(409);
    const res = await fetch(`${baseUrl}/posts/p1`, { method: 'DELETE', headers: { 'x-actor-id': 'u1' } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('CONFLICT');
  });

  it('delete responds with the same body in both: { success: true, deleted: <id> }', async () => {
    await seed();
    // Unlink p1 everywhere first (earlier tests tag it), then both apps drop it.
    for (const linkId of ['pt5', 'p1']) {
      await viaGenerated('untag_post', 'POST', '/posts/p1/untag', { id: linkId });
      await viaStart('POST', '/posts/p1/untag', { id: linkId });
    }
    const [fromGenerated, fromStart] = await bothResponses('delete_post', 'DELETE', '/posts/p1', null);
    expect(fromGenerated).toEqual({ success: true, deleted: 'p1' });
    expect(fromStart).toEqual(fromGenerated);
  });

  it('dissociate responds with the same body in both: { success: true, deleted: <id> }', async () => {
    await seed();
    const link = { id: 'pt9', post_id: 'p1', tag_id: 't9' };
    expect(await viaGenerated('tag_post', 'POST', '/posts/p1/tag', link)).toBe(200);
    expect(await viaStart('POST', '/posts/p1/tag', link)).toBe(200);
    const [fromGenerated, fromStart] = await bothResponses('untag_post', 'POST', '/posts/p1/untag', { id: 'pt9' });
    expect(fromGenerated).toEqual({ success: true, deleted: 'pt9' });
    expect(fromStart).toEqual(fromGenerated);
  });
});

describe('unknown query/body fields are 400 VALIDATION_ERROR in both apps', () => {
  /** Runs a generated handler and returns the thrown error (or null on success). */
  async function generatedError(
    name: string,
    query: Record<string, string>,
    body: unknown,
    params: Record<string, string> = {},
  ): Promise<SysmaraError | null> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    try {
      await handler({
        params, query, body,
        actor: { id: 'u1', roles: ['editor', 'admin'], attributes: {} },
        capability: name,
      });
      return null;
    } catch (err) {
      if (err instanceof SysmaraError) return err;
      throw err;
    }
  }

  async function startError(method: string, path: string, body?: unknown): Promise<{ status: number; error: Record<string, unknown> }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor,admin', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as { error: Record<string, unknown> };
    return { status: res.status, error: json.error };
  }

  it('GET /posts?unknown=x', async () => {
    const started = await startError('GET', '/posts?unknown=x');
    expect(started.status).toBe(400);
    expect(started.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { entity: 'post', fields: ['unknown'] } });
    const gen = await generatedError('list_posts', { unknown: 'x' }, undefined);
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ entity: 'post', fields: ['unknown'] });
  });

  it('GET /posts?order_by=nope', async () => {
    const started = await startError('GET', '/posts?order_by=nope');
    expect(started.status).toBe(400);
    expect(started.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { entity: 'post', fields: ['nope'] } });
    const gen = await generatedError('list_posts', { order_by: 'nope' }, undefined);
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ entity: 'post', fields: ['nope'] });
  });

  it('create with a body key the entity does not define', async () => {
    const body = { title: 'x', bogus: 1 };
    const started = await startError('POST', '/posts', body);
    expect(started.status).toBe(400);
    expect(started.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { fields: ['bogus'] } });
    const gen = await generatedError('create_post', {}, body);
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toMatchObject({ fields: ['bogus'] });
  });

  it('update with a body key the entity does not define', async () => {
    await seed();
    const body = { title: 'x', bogus: 1 };
    const started = await startError('PUT', '/posts/p1', body);
    expect(started.status).toBe(400);
    expect(started.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { fields: ['bogus'] } });
    const gen = await generatedError('update_post', {}, body, { id: 'p1' });
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toMatchObject({ fields: ['bogus'] });
  });

  it('associate with a body key the link entity does not define', async () => {
    await seed();
    const body = { id: 'pt30', tag_id: 't30', bogus: 1 };
    const started = await startError('POST', '/posts/p1/tag', body);
    expect(started.status).toBe(400);
    expect(started.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { entity: 'post_tag', fields: ['bogus'] } });
    const gen = await generatedError('tag_post', {}, body, { id: 'p1' });
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ entity: 'post_tag', fields: ['bogus'] });
    expect(await generatedOrm.repository<Record<string, unknown>>('post_tag', 'get_post_tag').findById('pt30')).toBeNull();
    expect((await fetch(`${baseUrl}/post_tags/pt30`)).status).toBe(404);
  });
});

describe('consistent validation between start and generated handlers', () => {
  async function generatedFailure(name: string, ctx: Partial<HandlerContext>): Promise<SysmaraError | null> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    try {
      await handler({
        params: {}, query: {}, body: undefined,
        actor: { id: 'u1', roles: ['editor'], attributes: {} },
        capability: name,
        ...ctx,
      });
      return null;
    } catch (err) {
      if (err instanceof SysmaraError) return err;
      throw err;
    }
  }

  it.each(['abc', '-1'])('list with limit=%s: same 400 details.field in both', async (limit) => {
    const res = await fetch(`${baseUrl}/posts?limit=${limit}`, { headers: { 'x-actor-roles': 'editor' } });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { message: string; details: unknown } };
    const gen = await generatedFailure('list_posts', { query: { limit } });
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ field: 'limit' });
    expect(json.error.details).toEqual(gen?.details);
    expect(json.error.message).toBe(gen?.message);
  });

  it('list with limit above the 1000 cap: same 400 in both', async () => {
    const res = await fetch(`${baseUrl}/posts?limit=1001`, { headers: { 'x-actor-roles': 'editor' } });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { message: string; details: unknown } };
    const gen = await generatedFailure('list_posts', { query: { limit: '1001' } });
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ field: 'limit', max: 1000 });
    expect(json.error.details).toEqual(gen?.details);
    expect(json.error.message).toBe(gen?.message);
  });

  it('list with offset=x: details.field is offset in both', async () => {
    const res = await fetch(`${baseUrl}/posts?offset=x`, { headers: { 'x-actor-roles': 'editor' } });
    const json = (await res.json()) as { error: { details: unknown } };
    const gen = await generatedFailure('list_posts', { query: { offset: 'x' } });
    expect(json.error.details).toEqual({ field: 'offset' });
    expect(gen?.details).toEqual({ field: 'offset' });
  });

  it.each([[[1, 2]], ['"text"'], [42]])('associate with a non-object body %j is a 400 in both', async (body) => {
    await seed();
    const res = await fetch(`${baseUrl}/posts/p1/tag`, {
      method: 'POST',
      headers: { 'x-actor-id': 'u1', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string; details: unknown } };
    expect(json.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { field: 'body' } });
    const gen = await generatedFailure('tag_post', { params: { id: 'p1' }, body });
    expect(gen?.statusCode).toBe(400);
    expect(gen?.details).toEqual({ field: 'body' });
  });
});

describe('custom capabilities, output projection and list filters agree in both apps', () => {
  async function generatedCall(name: string, ctx: Partial<HandlerContext>): Promise<{ status: number; value: unknown }> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    try {
      const value = await handler({
        params: {}, query: {}, body: null,
        actor: { id: 'u1', roles: ['editor'], attributes: {} },
        capability: name,
        ...ctx,
      });
      return { status: 200, value };
    } catch (err) {
      if (err instanceof SysmaraError) return { status: err.statusCode, value: { code: err.code, details: err.details } };
      throw err;
    }
  }

  async function startCall(method: string, path: string): Promise<{ status: number; value: unknown }> {
    const res = await fetch(`${baseUrl}${path}`, { method, headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor' } });
    const json = (await res.json()) as { error?: { code: string; details?: unknown } };
    return { status: res.status, value: json.error ? { code: json.error.code, details: json.error.details } : json };
  }

  it('a custom capability answers 501 NOT_IMPLEMENTED in both', async () => {
    await seed();
    const gen = await generatedCall('rebuild_post_index', { body: { id: 'p1' } });
    const started = await startCall('POST', '/rebuild-post-index');
    expect(gen.status).toBe(501);
    expect(started).toEqual(gen);
    expect(gen.value).toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });

  it('a read with declared output fields returns only those fields in both', async () => {
    await seed();
    const gen = await generatedCall('get_post_title', { params: { id: 'p4' } });
    const started = await startCall('GET', '/posts/p4/title');
    expect(Object.keys(gen.value as object).sort()).toEqual(['id', 'title']);
    expect(started).toEqual(gen);
  });

  it('list filters on a declared input in both', async () => {
    await seed();
    const gen = await generatedCall('list_posts', { query: { status: 'hidden' } });
    const started = await startCall('GET', '/posts?status=hidden');
    expect(gen.status).toBe(200);
    expect((gen.value as { items: Array<{ id: string }> }).items.map((p) => p.id)).toEqual(['p3']);
    expect(started).toEqual(gen);
  });

  it('a list filter on an undeclared column is a 400 in both', async () => {
    const gen = await generatedCall('list_posts', { query: { author_id: 'u1' } });
    const started = await startCall('GET', '/posts?author_id=u1');
    expect(gen).toEqual({ status: 400, value: { code: 'VALIDATION_ERROR', details: { entity: 'post', fields: ['author_id'] } } });
    expect(started).toEqual(gen);
  });
});

describe('booleans round-trip and drive policies identically in both apps', () => {
  it('a boolean written as true reads back as true, and a deny on it fires in both', async () => {
    const handler = generated.get('pin_post_flag');
    const create = generated.get('create_post');
    if (!handler || !create) throw new Error('missing generated handlers');
    const actor = { id: 'u1', roles: ['editor'], attributes: {} };
    const call = async (h: (c: HandlerContext) => Promise<unknown>, ctx: Partial<HandlerContext>): Promise<{ status: number; value: unknown }> => {
      try {
        return { status: 200, value: await h({ params: {}, query: {}, body: null, actor, capability: 'x', ...ctx }) };
      } catch (err) {
        if (err instanceof SysmaraError) return { status: err.statusCode, value: null };
        throw err;
      }
    };
    const http = async (method: string, path: string, body: unknown): Promise<{ status: number; value: unknown }> => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, value: res.status === 200 ? await res.json() : null };
    };

    expect((await call(create, { body: { id: 'pin1', title: 'Pin me' } })).status).toBe(200);
    expect((await http('POST', '/posts', { id: 'pin1', title: 'Pin me' })).status).toBe(200);

    const gen = await call(handler, { params: { id: 'pin1' }, body: { pinned: true } });
    const started = await http('PUT', '/posts/pin1/pin', { pinned: true });
    expect(gen.status).toBe(200);
    // (the in-memory driver of the generated app adds timestamps, so compare the fields that matter)
    for (const result of [gen, started]) {
      expect(result).toMatchObject({ status: 200, value: { id: 'pin1', title: 'Pin me', pinned: true } });
    }

    // pinned is now true: the deny fires in both
    expect((await call(handler, { params: { id: 'pin1' }, body: { pinned: false } })).status).toBe(403);
    expect((await http('PUT', '/posts/pin1/pin', { pinned: false })).status).toBe(403);
  });
});

describe('input values are type-checked identically in both apps', () => {
  async function both(name: string, method: string, path: string, params: Record<string, string>, body: unknown, query: Record<string, string> = {}): Promise<[unknown, unknown]> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    let gen: unknown = null;
    try {
      await handler({ params, query, body, actor: { id: 'u1', roles: ['editor', 'admin'], attributes: {} }, capability: name });
    } catch (err) {
      gen = err instanceof SysmaraError ? { status: err.statusCode, code: err.code, details: err.details } : err;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-actor-id': 'u1', 'x-actor-roles': 'editor,admin', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as { error?: { code: string; details?: unknown } };
    return [gen, json.error ? { status: res.status, code: json.error.code, details: json.error.details } : null];
  }

  it('an object for a string field is a 400 with details.field', async () => {
    await seed();
    const [gen, started] = await both('update_post', 'PUT', '/posts/p4', { id: 'p4' }, { title: { a: 1 } });
    expect(gen).toEqual({ status: 400, code: 'VALIDATION_ERROR', details: { field: 'title', expected: 'string' } });
    expect(started).toEqual(gen);
  });

  it('a string for a boolean field is a 400 with details.field', async () => {
    await seed();
    const [gen, started] = await both('pin_post_flag', 'PUT', '/posts/p4/pin', { id: 'p4' }, { pinned: 'yes' });
    expect(gen).toEqual({ status: 400, code: 'VALIDATION_ERROR', details: { field: 'pinned', expected: 'boolean' } });
    expect(started).toEqual(gen);
  });
});

describe('explicit routes with a named id parameter behave identically in both apps', () => {
  async function both(name: string, method: string, path: string, params: Record<string, string>, body: unknown, actorId = 'u1'): Promise<[unknown, unknown]> {
    const handler = generated.get(name);
    if (!handler) throw new Error(`no generated handler for ${name}`);
    let gen: unknown;
    try {
      gen = { status: 200, value: await handler({ params, query: {}, body, actor: { id: actorId, roles: [], attributes: {} }, capability: name }) };
    } catch (err) {
      if (!(err instanceof SysmaraError)) throw err;
      gen = { status: err.statusCode, value: err.code };
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-actor-id': actorId, 'content-type': 'application/json' },
      ...(body === null ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as { error?: { code: string } };
    return [gen, { status: res.status, value: json.error ? json.error.code : json }];
  }

  it('a read by :post_id loads the record for policies (403 for others, 404 for ghosts)', async () => {
    await seed();
    const [gen, started] = await both('show_post', 'GET', '/posts/p4/show', { post_id: 'p4' }, null);
    expect(gen).toMatchObject({ status: 200, value: { id: 'p4' } });
    expect(started).toMatchObject({ status: 200, value: { id: 'p4' } });
    const [genOther, startedOther] = await both('show_post', 'GET', '/posts/p4/show', { post_id: 'p4' }, null, 'u2');
    expect(genOther).toEqual({ status: 403, value: 'FORBIDDEN' });
    expect(startedOther).toEqual(genOther);
  });

  it('associate/dissociate under :post_id link and scope rows to that post', async () => {
    await seed();
    for (const [name, path, params, body, status] of [
      ['attach_tag_to_post', '/posts/p4/attach', { post_id: 'p4' }, { id: 'pt50', tag_id: 't50' }, 200],
      // pt50 belongs to p4, not p1: refused
      ['detach_tag_from_post', '/posts/p1/detach', { post_id: 'p1' }, { id: 'pt50' }, 404],
      ['detach_tag_from_post', '/posts/p4/detach', { post_id: 'p4' }, { id: 'pt50' }, 200],
    ] as const) {
      const [gen, started] = await both(name, 'POST', path, params, body);
      expect((gen as { status: number }).status, `${name} ${path}`).toBe(status);
      expect((started as { status: number }).status, `${name} ${path}`).toBe(status);
      if (name === 'attach_tag_to_post') {
        expect(gen).toMatchObject({ value: { id: 'pt50', post_id: 'p4', tag_id: 't50' } });
        expect(started).toMatchObject({ value: { id: 'pt50', post_id: 'p4', tag_id: 't50' } });
      }
    }
  });
});

describe('a missing record answers the same 404 in both apps', () => {
  it('names the entity (not its PascalCase type) in the message', async () => {
    const handler = generated.get('view_post');
    if (!handler) throw new Error('no generated handler for view_post');
    const gen = await handler({
      params: { id: 'ghost' }, query: {}, body: null,
      actor: { id: 'u1', roles: [], attributes: {} }, capability: 'view_post',
    }).catch((err: unknown) => err);
    const res = await fetch(`${baseUrl}/posts/ghost/view`, { headers: { 'x-actor-id': 'u1' } });
    const json = (await res.json()) as { error: { code: string; message: string } };
    expect(res.status).toBe(404);
    expect(gen).toMatchObject({ statusCode: 404, code: json.error.code, message: json.error.message });
    expect(json.error.message).toBe('post not found');
  });
});
