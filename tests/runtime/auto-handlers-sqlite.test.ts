/**
 * Auto-wired capability handlers against a real (in-memory) SQLite database:
 * regression tests for the PR #9 review findings (cross-owner dissociate,
 * custom capabilities, booleans, input types, named id route parameters).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createCapabilityHandler, resolveDissociationId } from '../../src/runtime/auto-handlers.js';
import type { AssociationWritePlan } from '../../src/model/capability-plans.js';
import { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import { ForbiddenError, NotFoundError, NotImplementedError, ValidationError } from '../../src/runtime/errors.js';
import type { DatabaseDriver, QueryResult } from '../../src/database/adapters/sysmara-orm/driver.js';
import type { CapabilitySpec, EntitySpec, HandlerContext, PolicySpec, SystemSpecs } from '../../src/types/index.js';

function cap(overrides: Partial<CapabilitySpec> & { name: string }): CapabilitySpec {
  return {
    description: 'x',
    module: 'core',
    entities: [],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

const entities: EntitySpec[] = [
  {
    name: 'user',
    description: 'u',
    module: 'core',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'name', type: 'string', required: true },
      { name: 'password_hash', type: 'string', required: false },
    ],
  },
  {
    name: 'workspace',
    description: 'w',
    module: 'core',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'name', type: 'string', required: true },
      { name: 'owner_id', type: 'string', required: true },
      { name: 'locked', type: 'boolean', required: false },
    ],
  },
  {
    name: 'workspace_member',
    description: 'm',
    module: 'core',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'workspace_id', type: 'string', required: true },
      { name: 'user_id', type: 'string', required: true },
    ],
  },
];

const policies: PolicySpec[] = [
  {
    name: 'workspace_owner',
    description: 'o',
    actor: 'user',
    capabilities: [],
    conditions: [{ field: 'actor.id', operator: 'is_owner', value: 'owner_id' }],
    effect: 'allow',
  },
  {
    name: 'not_locked',
    description: 'Locked workspaces cannot be edited',
    actor: 'user',
    capabilities: [],
    conditions: [{ field: 'resource.locked', operator: 'eq', value: 'true' }],
    effect: 'deny',
  },
];

const ws = ['workspace', 'workspace_member', 'user'];
const capabilities: CapabilitySpec[] = [
  cap({ name: 'kick_workspace', entities: ws, input: [{ name: 'id', type: 'string', required: true }], policies: ['workspace_owner'] }),
  cap({ name: 'unlink_workspace', entities: ['workspace'], policies: ['workspace_owner'] }),
  cap({
    name: 'update_workspace',
    entities: ['workspace'],
    input: [{ name: 'name', type: 'string', required: false }, { name: 'locked', type: 'boolean', required: false }],
    policies: ['workspace_owner', 'not_locked'],
  }),
  cap({ name: 'get_workspace', entities: ['workspace'] }),
  cap({
    name: 'show_workspace', entities: ['workspace'], policies: ['workspace_owner'],
    operation: 'read', route: { method: 'GET', path: '/workspaces/:workspace_id/show' },
  }),
  cap({
    name: 'remove_member', entities: ws, policies: ['workspace_owner'], operation: 'dissociate',
    route: { method: 'POST', path: '/orgs/:org/workspaces/:workspace_id/remove' },
  }),
  // A custom capability (no CRUD verb) with no policies of its own.
  cap({ name: 'reset_password', entities: ['user'], input: [{ name: 'id', type: 'string', required: true }] }),
  cap({
    name: 'get_user',
    entities: ['user'],
    output: [{ name: 'id', type: 'string', required: true }, { name: 'name', type: 'string', required: true }],
  }),
  cap({ name: 'find_user', entities: ['user'], output: [{ name: 'user', type: 'user', required: true }] }),
  cap({
    name: 'list_users',
    entities: ['user'],
    input: [{ name: 'name', type: 'string', required: false }],
    output: [{ name: 'id', type: 'string', required: true }, { name: 'name', type: 'string', required: true }],
  }),
  cap({
    name: 'create_user',
    entities: ['user'],
    input: [{ name: 'name', type: 'string', required: true }, { name: 'password_hash', type: 'string', required: false }],
    output: [{ name: 'id', type: 'string', required: true }, { name: 'name', type: 'string', required: true }],
  }),
];

const specs: SystemSpecs = {
  entities,
  capabilities,
  policies,
  invariants: [],
  modules: [],
  flows: [],
  safeEditZones: [],
  glossary: [],
};

const alice = { id: 'alice', roles: [], attributes: {} };

function ctx(overrides: Partial<HandlerContext>): HandlerContext {
  return {
    params: {},
    query: {},
    body: null,
    actor: { id: 'anonymous', roles: [], attributes: {} },
    capability: 'x',
    ...overrides,
  };
}

function handler(name: string): (c: HandlerContext) => Promise<unknown> {
  const c = capabilities.find((x) => x.name === name);
  if (!c) throw new Error(name);
  return createCapabilityHandler(c, orm, specs);
}

let orm: SysmaraORM;

async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(',')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})`;
  await orm.getDriver().query(sql, Object.values(row));
}

beforeEach(async () => {
  orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite', connectionString: ':memory:' }, specs);
  await orm.connect();
  await orm.applySchema();
  await insert('user', { id: 'u1', name: 'Victim', password_hash: 'bcrypt$secret' });
  await insert('workspace', { id: 'wa', name: 'A', owner_id: 'alice' });
  await insert('workspace', { id: 'wb', name: 'B', owner_id: 'bob' });
  await insert('workspace_member', { id: 'm-bob', workspace_id: 'wb', user_id: 'u1' });
  await insert('workspace_member', { id: 'm-alice', workspace_id: 'wa', user_id: 'u1' });
});

afterEach(async () => {
  await orm.disconnect();
});

describe('dissociate removes only links of the authorized owner', () => {
  const members = (): ReturnType<SysmaraORM['repository']> => orm.repository('workspace_member', 'kick_workspace');

  it("alice cannot remove a member of bob's workspace through her own workspace route (404)", async () => {
    const kick = handler('kick_workspace');
    await expect(kick(ctx({ params: { id: 'wa' }, body: { id: 'm-bob' }, actor: alice }))).rejects.toBeInstanceOf(NotFoundError);
    expect(await members().findById('m-bob')).not.toBeNull();
  });

  it('a link id that does not exist is a 404', async () => {
    const kick = handler('kick_workspace');
    await expect(kick(ctx({ params: { id: 'wa' }, body: { id: 'ghost' }, actor: alice }))).rejects.toMatchObject({
      statusCode: 404,
      message: 'workspace_member not found',
    });
  });

  it("alice removes a member of her own workspace", async () => {
    const kick = handler('kick_workspace');
    await expect(kick(ctx({ params: { id: 'wa' }, body: { id: 'm-alice' }, actor: alice }))).resolves.toEqual({
      success: true,
      deleted: 'm-alice',
    });
    expect(await members().findById('m-alice')).toBeNull();
  });

  it('a single-entity dissociate deletes only the authorized :id record, never another body id', async () => {
    const unlink = handler('unlink_workspace');
    await expect(unlink(ctx({ params: { id: 'wa' }, body: { id: 'wb' }, actor: alice }))).rejects.toBeInstanceOf(NotFoundError);
    expect(await orm.repository('workspace', 'unlink_workspace').findById('wb')).not.toBeNull();
  });
});

describe('custom capabilities are not auto-served', () => {
  it('reset_password answers 501 NOT_IMPLEMENTED and never returns the user record', async () => {
    const reset = handler('reset_password');
    const result = await reset(ctx({ body: { id: 'u1' } })).catch((e: unknown) => e);
    expect(result).toBeInstanceOf(NotImplementedError);
    expect(result).not.toMatchObject({ password_hash: 'bcrypt$secret' });
  });
});

describe('responses follow the declared outputs', () => {
  it('a read returns only the declared output fields', async () => {
    await expect(handler('get_user')(ctx({ params: { id: 'u1' } }))).resolves.toEqual({ id: 'u1', name: 'Victim' });
  });

  it('an output naming the entity (no entity fields) returns the whole record', async () => {
    await expect(handler('find_user')(ctx({ params: { id: 'u1' } }))).resolves.toMatchObject({ password_hash: 'bcrypt$secret' });
  });

  it('a create returns only the declared output fields', async () => {
    const created = await handler('create_user')(ctx({ body: { name: 'New', password_hash: 'h' } }));
    expect(Object.keys(created as object).sort()).toEqual(['id', 'name']);
    expect(created).toMatchObject({ name: 'New' });
  });

  it('list items are projected to the declared output fields', async () => {
    const listed = (await handler('list_users')(ctx({}))) as { items: unknown[] };
    expect(listed.items).toEqual([{ id: 'u1', name: 'Victim' }]);
  });
});

describe('list filters are restricted to declared inputs', () => {
  it('filters on a declared input', async () => {
    const listed = (await handler('list_users')(ctx({ query: { name: 'Nobody' } }))) as { items: unknown[] };
    expect(listed.items).toEqual([]);
  });

  it('a filter on an entity field that is not a declared input is a 400 (no probing password_hash)', async () => {
    const err = await handler('list_users')(ctx({ query: { password_hash: 'bcrypt$secret' } })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).toMatchObject({ details: { entity: 'user', fields: ['password_hash'] } });
  });

  it('ordering by a field the response does not expose is a 400', async () => {
    const err = await handler('list_users')(ctx({ query: { order_by: 'password_hash' } })).catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 400, details: { entity: 'user', fields: ['password_hash'] } });
    await expect(handler('list_users')(ctx({ query: { order_by: 'name', order_dir: 'desc' } }))).resolves.toMatchObject({ count: 1 });
  });
});

describe('booleans round-trip on SQLite', () => {
  it('writing locked=true is accepted (not a 500 TypeError) and reads back as a boolean', async () => {
    const update = handler('update_workspace');
    await expect(update(ctx({ params: { id: 'wa' }, body: { locked: true }, actor: alice }))).resolves.toMatchObject({ id: 'wa', locked: true });
    await expect(handler('get_workspace')(ctx({ params: { id: 'wa' } }))).resolves.toMatchObject({ locked: true });
    await expect(handler('get_workspace')(ctx({ params: { id: 'wb' } }))).resolves.toMatchObject({ locked: null });
  });

  it('a locked workspace is denied by not_locked', async () => {
    const update = handler('update_workspace');
    await update(ctx({ params: { id: 'wa' }, body: { locked: true }, actor: alice }));
    await expect(update(ctx({ params: { id: 'wa' }, body: { name: 'changed' }, actor: alice }))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('false is stored and read back as false and does not trigger the deny', async () => {
    const update = handler('update_workspace');
    await expect(update(ctx({ params: { id: 'wa' }, body: { locked: false }, actor: alice }))).resolves.toMatchObject({ locked: false });
    await expect(update(ctx({ params: { id: 'wa' }, body: { name: 'ok' }, actor: alice }))).resolves.toMatchObject({ name: 'ok' });
  });
});

describe('a deny on a boolean column fires on every provider', () => {
  /** A driver returning the workspace row as the provider's client library reports it. */
  function providerDriver(provider: DatabaseDriver['provider'], locked: unknown): DatabaseDriver {
    return {
      provider,
      connect: () => Promise.resolve(),
      disconnect: () => Promise.resolve(),
      exec: () => Promise.resolve(),
      isConnected: () => true,
      query: (): Promise<QueryResult> =>
        Promise.resolve({ rows: [{ id: 'wa', name: 'A', owner_id: 'alice', locked }], rowCount: 1 }),
    };
  }

  // pg returns BOOLEAN as true; mysql2 returns TINYINT(1) as 1; better-sqlite3 returns INTEGER 1
  it.each([
    ['postgresql', true],
    ['mysql', 1],
    ['sqlite', 1],
  ] as const)('%s (locked stored as %s)', async (provider, locked) => {
    const providerOrm = new SysmaraORM({ adapter: 'sysmara-orm', provider }, specs);
    providerOrm.setDriver(providerDriver(provider, locked));
    const c = capabilities.find((x) => x.name === 'update_workspace');
    if (!c) throw new Error('update_workspace');
    const update = createCapabilityHandler(c, providerOrm, specs);
    await expect(update(ctx({ params: { id: 'wa' }, body: { name: 'x' }, actor: alice }))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('input values are checked against the entity field types before writing', () => {
  it('an object value for a string input is a 400 (not an unhandled driver error)', async () => {
    const err = await handler('update_workspace')(ctx({ params: { id: 'wa' }, body: { name: { a: 1 } }, actor: alice })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).toMatchObject({ details: { field: 'name' } });
  });

  it.each([['yes'], [2], [[true]]])('a boolean input given %j is a 400', async (locked) => {
    const err = await handler('update_workspace')(ctx({ params: { id: 'wa' }, body: { locked }, actor: alice })).catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 400, details: { field: 'locked' } });
  });

  it('a boolean input given 1 is stored as true', async () => {
    await expect(handler('update_workspace')(ctx({ params: { id: 'wa' }, body: { locked: 1 }, actor: alice }))).resolves.toMatchObject({ locked: true });
  });
});

describe('explicit routes may name their id parameter', () => {
  it('GET /workspaces/:workspace_id/show serves the owner and forbids others', async () => {
    const show = handler('show_workspace');
    await expect(show(ctx({ params: { workspace_id: 'wa' }, actor: alice }))).resolves.toMatchObject({ id: 'wa' });
    await expect(show(ctx({ params: { workspace_id: 'wb' }, actor: alice }))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a dissociate under /orgs/:org/workspaces/:workspace_id scopes links to :workspace_id', async () => {
    const remove = handler('remove_member');
    const params = { org: 'o1', workspace_id: 'wa' };
    await expect(remove(ctx({ params, body: { id: 'm-bob' }, actor: alice }))).rejects.toBeInstanceOf(NotFoundError);
    await expect(remove(ctx({ params, body: { id: 'm-alice' }, actor: alice }))).resolves.toEqual({ success: true, deleted: 'm-alice' });
  });
});

describe('resolveDissociationId', () => {
  const plan: AssociationWritePlan = { entity: 'post_tag', writable: [], known: null, types: {}, owner: 'post', ownerKey: 'post_id', idParam: 'id' };
  const find = (row: object | null) => (): Promise<object | null> => Promise.resolve(row);

  it('uses the body id as given when the route names no owner', async () => {
    await expect(resolveDissociationId({ params: {}, body: { id: 'pt1' } }, plan, find(null))).resolves.toBe('pt1');
  });

  it('is a 400 without a body id', async () => {
    await expect(resolveDissociationId({ params: { id: 'p1' }, body: {} }, plan, find(null))).rejects.toMatchObject({ statusCode: 400 });
    await expect(resolveDissociationId({ params: {}, body: null }, plan, find(null))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is a 404 when the link entity has no owner column to check (fails closed)', async () => {
    const noKey: AssociationWritePlan = { ...plan, ownerKey: null };
    await expect(
      resolveDissociationId({ params: { id: 'p1' }, body: { id: 'pt1' } }, noKey, find({ id: 'pt1' })),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('is a 404 when the owner column is null, and accepts a matching owner', async () => {
    const ctxP1 = { params: { id: 'p1' }, body: { id: 'pt1' } };
    await expect(resolveDissociationId(ctxP1, plan, find({ id: 'pt1', post_id: null }))).rejects.toBeInstanceOf(NotFoundError);
    await expect(resolveDissociationId(ctxP1, plan, find({ id: 'pt1', post_id: 'p1' }))).resolves.toBe('pt1');
  });
});
