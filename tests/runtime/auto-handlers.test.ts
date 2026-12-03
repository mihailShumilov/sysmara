import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage } from 'node:http';
import {
  createCapabilityHandler,
  headerActorExtractor,
  parsePaginationParam,
  validateRequiredInputs,
  pickWritableInput,
  pickAssociationInput,
  requireObjectBody,
} from '../../src/runtime/auto-handlers.js';
import {
  associationWritePlan,
  capabilityWritePlan,
  createDefaults,
  listQueryPlan,
  requiredInputNames,
} from '../../src/model/capability-plans.js';
import * as root from '../../src/index.js';
import * as runtime from '../../src/runtime/index.js';
import { checkFieldValue, parseListQuery, DEFAULT_MAX_LIMIT } from '../../src/runtime/auto-handlers.js';
import { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import { createInMemoryDriver } from '../../src/database/adapters/sysmara-orm/driver.js';
import { NotFoundError, ValidationError } from '../../src/runtime/errors.js';
import { SysmaraServer } from '../../src/runtime/server.js';
import type { CapabilitySpec, HandlerContext, SystemSpecs } from '../../src/types/index.js';

function makeCapability(overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name: 'list_todos',
    description: 'Lists todos',
    module: 'tasks',
    entities: ['todo'],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'todo',
        description: 'A todo',
        module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
        ],
      },
    ],
    capabilities: [
      makeCapability(),
      makeCapability({ name: 'create_todo', input: [{ name: 'title', type: 'string', required: true }] }),
      ...['get_todo', 'update_todo', 'delete_todo', 'untag_todo', 'complete_todo'].map((name) =>
        makeCapability({ name }),
      ),
    ],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

function makeCtx(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    params: {},
    query: {},
    body: null,
    actor: { id: 'anonymous', roles: [], attributes: {} },
    capability: 'list_todos',
    ...overrides,
  };
}

describe('headerActorExtractor', () => {
  const req = (headers: Record<string, string | string[]>): IncomingMessage => ({ headers }) as unknown as IncomingMessage;

  it('reads X-Actor-Id and trimmed X-Actor-Roles', async () => {
    await expect(headerActorExtractor(req({ 'x-actor-id': 'u1', 'x-actor-roles': 'admin, editor' })))
      .resolves.toEqual({ id: 'u1', roles: ['admin', 'editor'], attributes: {} });
  });

  it('falls back to an anonymous actor without roles', async () => {
    await expect(headerActorExtractor(req({}))).resolves.toEqual({ id: 'anonymous', roles: [], attributes: {} });
    await expect(headerActorExtractor(req({ 'x-actor-id': '  ', 'x-actor-roles': ' , ' })))
      .resolves.toEqual({ id: 'anonymous', roles: [], attributes: {} });
  });

  it('uses the first value of a repeated header', async () => {
    await expect(headerActorExtractor(req({ 'x-actor-id': ['u1', 'u2'], 'x-actor-roles': ['admin', 'root'] })))
      .resolves.toEqual({ id: 'u1', roles: ['admin'], attributes: {} });
  });

  it('is exported from the package root', () => {
    expect(root.headerActorExtractor).toBe(headerActorExtractor);
  });
});

describe('parsePaginationParam', () => {
  it('returns the fallback when the value is absent or empty', () => {
    expect(parsePaginationParam(undefined, 'limit', 50)).toBe(50);
    expect(parsePaginationParam('', 'offset', 0)).toBe(0);
  });

  it('parses non-negative integers', () => {
    expect(parsePaginationParam('0', 'offset', 0)).toBe(0);
    expect(parsePaginationParam('25', 'limit', 50)).toBe(25);
  });

  it.each(['abc', '-1', '1.5', '10abc', ' 5'])('rejects %j with a ValidationError', (raw) => {
    expect(() => parsePaginationParam(raw, 'limit', 50)).toThrow(ValidationError);
  });

  it('rejects digit strings beyond the safe integer range (they would lose precision)', () => {
    expect(parsePaginationParam(String(Number.MAX_SAFE_INTEGER), 'offset', 0)).toBe(Number.MAX_SAFE_INTEGER);
    for (const raw of ['9007199254740992', '99999999999999999999', '1'.repeat(400)]) {
      try {
        parsePaginationParam(raw, 'offset', 0);
        expect.unreachable(`${raw} was accepted`);
      } catch (err) {
        expect(err).toBeInstanceOf(ValidationError);
        expect((err as ValidationError).message).toBe('Invalid offset: must be a non-negative integer');
        expect((err as ValidationError).details).toEqual({ field: 'offset' });
      }
    }
  });
});

describe('createCapabilityHandler list operation', () => {
  let orm: SysmaraORM;
  const specs = makeSpecs();

  beforeEach(async () => {
    orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
    const driver = createInMemoryDriver('sqlite');
    await driver.connect();
    orm.setDriver(driver);
    await orm.applySchema();
  });

  it('lists with valid pagination and direction', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    const result = await handler(makeCtx({ query: { limit: '10', offset: '0', order_by: 'title', order_dir: 'desc' } }));
    expect(result).toEqual({ items: [], count: 0, limit: 10, offset: 0 });
  });

  it('rejects an injected order_dir with a 400 ValidationError', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { order_by: 'title', order_dir: 'ASC; DROP TABLE todo' } })))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a NaN limit instead of passing it through', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { limit: 'abc' } }))).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a negative offset', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { offset: '-5' } }))).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('createCapabilityHandler error branches', () => {
  let orm: SysmaraORM;
  const specs = makeSpecs();

  beforeEach(async () => {
    orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
    const driver = createInMemoryDriver('sqlite');
    await driver.connect();
    orm.setDriver(driver);
    await orm.applySchema();
  });

  it('create: missing required input throws ValidationError', async () => {
    const cap = makeCapability({
      name: 'create_todo',
      input: [{ name: 'title', type: 'string', required: true }],
    });
    const handler = createCapabilityHandler(cap, orm, specs);
    await expect(handler(makeCtx({ body: {} }))).rejects.toThrow(ValidationError);
    await expect(handler(makeCtx({ body: {} }))).rejects.toThrow('Missing required field: title');
  });

  it('create: an omitted optional input that is a required entity field gets its default', async () => {
    const withRole = makeSpecs({
      entities: [{
        name: 'todo', description: 'A todo', module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'role', type: 'string', required: true },
          { name: 'note', type: 'string', required: false },
        ],
      }],
    });
    const cap = makeCapability({
      name: 'create_todo',
      input: [
        { name: 'title', type: 'string', required: true },
        { name: 'role', type: 'string', required: false },
        { name: 'note', type: 'string', required: false },
      ],
    });
    const roleOrm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, withRole);
    await roleOrm.connect();
    await roleOrm.applySchema();
    const handler = createCapabilityHandler(cap, roleOrm, withRole);
    const created = (await handler(makeCtx({ body: { title: 'a' } }))) as Record<string, unknown>;
    expect(created.role).toBe('user');
    // Optional entity fields stay unset
    expect(created.note).toBeUndefined();
    // A provided value wins over the default
    const given = (await handler(makeCtx({ body: { title: 'b', role: 'admin' } }))) as Record<string, unknown>;
    expect(given.role).toBe('admin');
  });

  it('read: missing id throws ValidationError, unknown id throws NotFoundError', async () => {
    const handler = createCapabilityHandler(makeCapability({ name: 'get_todo' }), orm, specs);
    await expect(handler(makeCtx())).rejects.toBeInstanceOf(ValidationError);
    await expect(handler(makeCtx({ params: { id: 'nope' } }))).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each(['update_todo', 'delete_todo', 'untag_todo'])('%s: missing id throws ValidationError', async (name) => {
    const handler = createCapabilityHandler(makeCapability({ name }), orm, specs);
    await expect(handler(makeCtx())).rejects.toBeInstanceOf(ValidationError);
  });

  it('status transition: missing id throws ValidationError, unknown id throws NotFoundError', async () => {
    const handler = createCapabilityHandler(makeCapability({ name: 'complete_todo' }), orm, specs);
    await expect(handler(makeCtx())).rejects.toBeInstanceOf(ValidationError);
    await expect(handler(makeCtx({ params: { id: 'nope' } }))).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('createCapabilityHandler over HTTP', () => {
  let server: SysmaraServer;
  let baseUrl: string;

  beforeEach(async () => {
    const specs = makeSpecs();
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
    const driver = createInMemoryDriver('sqlite');
    await driver.connect();
    orm.setDriver(driver);
    await orm.applySchema();

    server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    const create = makeCapability({ name: 'create_todo', input: [{ name: 'title', type: 'string', required: true }] });
    server.post('/todos', 'create_todo', createCapabilityHandler(create, orm, specs));
    server.get('/todos/:id', 'get_todo', createCapabilityHandler(makeCapability({ name: 'get_todo' }), orm, specs));
    server.get('/todos', 'list_todos', createCapabilityHandler(makeCapability(), orm, specs));
    await server.start();
    const addr = server.getAddress();
    if (!addr) throw new Error('server not listening');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await server.stop();
  });

  it('returns 404 with NOT_FOUND for an unknown id', async () => {
    const res = await fetch(`${baseUrl}/todos/missing`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; capability: string } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.capability).toBe('get_todo');
  });

  it('returns 400 with VALIDATION_ERROR for missing required input', async () => {
    const res = await fetch(`${baseUrl}/todos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for an invalid order_dir', async () => {
    const res = await fetch(`${baseUrl}/todos?order_by=title&order_dir=sideways`);
    expect(res.status).toBe(400);
  });
});

describe('createDefaults', () => {
  it('defaults every required entity field except id and timestamps', () => {
    expect(createDefaults({
      name: 'user', description: 'u', module: 'm',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'role', type: 'string', required: true },
        { name: 'status', type: 'string', required: true, constraints: [{ type: 'enum', value: ['active', 'off'] }] },
        { name: 'age', type: 'number', required: true },
        { name: 'bio', type: 'string', required: false },
        { name: 'created_at', type: 'date', required: true },
        { name: 'updated_at', type: 'date', required: true },
      ],
    })).toEqual({ role: 'user', status: 'active', age: 0 });
    expect(createDefaults(undefined)).toEqual({});
  });

  it('never defaults a required input of the capability', () => {
    const entity = {
      name: 'user', description: 'u', module: 'm',
      fields: [
        { name: 'role', type: 'string', required: true },
        { name: 'email', type: 'string', required: true },
      ],
    };
    const capability = {
      input: [{ name: 'email', required: true }, { name: 'role', required: false }],
    };
    expect(createDefaults(entity, capability)).toEqual({ role: 'user' });
  });
});

describe('validateRequiredInputs', () => {
  const capability = {
    input: [
      { name: 'title', required: true },
      { name: 'note', required: false },
      { name: 'count', required: true },
    ],
  };

  it('lists required inputs in declaration order', () => {
    expect(requiredInputNames(capability)).toEqual(['title', 'count']);
  });

  it('accepts a body that has every required input, including falsy values', () => {
    expect(() => validateRequiredInputs(capability, { title: '', count: 0, extra: 1 })).not.toThrow();
    expect(() => validateRequiredInputs(['title'], { title: null })).not.toThrow();
  });

  it('rejects the first missing input with a 400 naming the field', () => {
    let caught: unknown;
    try {
      validateRequiredInputs(capability, { title: 'x', count: undefined });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    expect(caught).toMatchObject({ statusCode: 400, message: 'Missing required field: count', details: { field: 'count' } });
  });

  it('treats a missing or non-object body as empty', () => {
    for (const body of [undefined, null, 'title', ['title']]) {
      expect(() => validateRequiredInputs(['title'], body)).toThrow('Missing required field: title');
    }
    expect(() => validateRequiredInputs([], null)).not.toThrow();
  });
});

describe('capabilityWritePlan / pickWritableInput (mass-assignment guard)', () => {
  const entity = {
    name: 'post',
    description: 'A post',
    module: 'content',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'author_id', type: 'string', required: true },
      { name: 'status', type: 'string', required: false },
    ],
  };
  const capability = {
    input: [
      { name: 'id', required: false },
      { name: 'title', required: true },
      { name: 'confirm', required: false },
    ],
  };

  it('create writes declared inputs that are entity columns (id included when declared)', () => {
    expect(capabilityWritePlan(entity, capability, 'create')).toEqual({
      entity: 'post',
      writable: ['id', 'title'],
      known: ['id', 'title', 'author_id', 'status', 'confirm'],
      types: { id: 'string', title: 'string' },
    });
  });

  it('update never writes id', () => {
    expect(capabilityWritePlan(entity, capability, 'update').writable).toEqual(['title']);
  });

  it('an unknown entity yields an empty writable set and no key check', () => {
    const plan = capabilityWritePlan(undefined, capability, 'create');
    expect(plan).toEqual({ entity: 'unknown', writable: [], known: null, types: {} });
    expect(pickWritableInput({ anything: 1 }, plan)).toEqual({});
  });

  it('drops known-but-undeclared columns (e.g. owner fields) and non-column inputs', () => {
    const plan = capabilityWritePlan(entity, capability, 'update');
    expect(pickWritableInput({ id: 'x', title: 'T', author_id: 'evil', status: 'won', confirm: true }, plan))
      .toEqual({ title: 'T' });
  });

  it('skips undefined values and treats a non-object body as empty', () => {
    const plan = capabilityWritePlan(entity, capability, 'create');
    expect(pickWritableInput({ title: undefined }, plan)).toEqual({});
    for (const body of [undefined, null, 'x', ['title']]) {
      expect(pickWritableInput(body, plan)).toEqual({});
    }
  });

  it('rejects keys unknown to both the entity and the capability with a 400 naming them', () => {
    const plan = capabilityWritePlan(entity, capability, 'create');
    let caught: unknown;
    try {
      pickWritableInput({ title: 'T', bogus: 1, other: 2 }, plan);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    expect(caught).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      details: { entity: 'post', fields: ['bogus', 'other'] },
    });
  });

  it('pickWritableInput is exported from the package root; capabilityWritePlan from the runtime subpath', () => {
    expect(runtime.capabilityWritePlan).toBe(capabilityWritePlan);
    expect(root.pickWritableInput).toBe(pickWritableInput);
    expect('capabilityWritePlan' in root).toBe(false);
  });
});

describe('associationWritePlan / pickAssociationInput (associate mass-assignment guard)', () => {
  const link = {
    name: 'post_tag',
    description: 'A tag on a post',
    module: 'content',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'post_id', type: 'string', required: true },
      { name: 'tag_id', type: 'string', required: true },
      { name: 'approved_by', type: 'string', required: false },
    ],
  };
  const capability = { input: [{ name: 'tag_id', required: true }, { name: 'post_id', required: false }] };
  const ctx = (body: unknown, id?: string): Pick<HandlerContext, 'body' | 'params'> => ({
    body,
    params: id === undefined ? {} : { id },
  });

  it('writes declared link columns except the owner FK, which it names', () => {
    expect(associationWritePlan(link, 'post', capability)).toEqual({
      entity: 'post_tag',
      writable: ['tag_id'],
      known: ['id', 'post_id', 'tag_id', 'approved_by'],
      types: { tag_id: 'string' },
      owner: 'post',
      ownerKey: 'post_id',
      idParam: 'id',
    });
  });

  it('has no owner FK when the link entity is the owner or lacks <owner>_id', () => {
    expect(associationWritePlan(link, 'post_tag', capability).ownerKey).toBeNull();
    expect(associationWritePlan(link, 'comment', capability).ownerKey).toBeNull();
    expect(associationWritePlan(undefined, 'post', capability)).toEqual({
      entity: 'unknown', writable: [], known: null, types: {}, owner: 'post', ownerKey: null, idParam: 'id',
    });
  });

  it('sets the owner FK from :id, ignores the body value and drops undeclared columns', () => {
    const plan = associationWritePlan(link, 'post', capability);
    expect(pickAssociationInput(ctx({ id: 'x', post_id: 'other', tag_id: 't1', approved_by: 'evil' }, 'p1'), plan))
      .toEqual({ post_id: 'p1', tag_id: 't1' });
  });

  it('never takes the owner FK from the body, even without a route :id', () => {
    const plan = associationWritePlan(link, 'post', capability);
    expect(pickAssociationInput(ctx({ post_id: 'other', tag_id: 't1' }), plan)).toEqual({ tag_id: 't1' });
    expect(pickAssociationInput(ctx({ tag_id: 't1' }, ''), plan)).toEqual({ tag_id: 't1' });
  });

  it('rejects unknown keys and non-object bodies with a 400; an absent body is {}', () => {
    const plan = associationWritePlan(link, 'post', capability);
    expect(() => pickAssociationInput(ctx({ tag_id: 't1', bogus: 1 }, 'p1'), plan)).toThrow(ValidationError);
    expect(() => pickAssociationInput(ctx([1], 'p1'), plan)).toThrow(ValidationError);
    expect(pickAssociationInput(ctx(undefined, 'p1'), plan)).toEqual({ post_id: 'p1' });
  });

  it('pickAssociationInput is exported from the package root; associationWritePlan from the runtime subpath', () => {
    expect(runtime.associationWritePlan).toBe(associationWritePlan);
    expect(root.pickAssociationInput).toBe(pickAssociationInput);
  });
});

describe('requireObjectBody', () => {
  it('returns objects, treats an absent body as {}', () => {
    expect(requireObjectBody({ a: 1 })).toEqual({ a: 1 });
    expect(requireObjectBody(undefined)).toEqual({});
    expect(requireObjectBody(null)).toEqual({});
    expect(runtime.requireObjectBody).toBe(requireObjectBody);
  });

  it.each([[[1]], ['x'], [3], [true]])('rejects %j with a 400 on field body', (body) => {
    expect(() => requireObjectBody(body)).toThrow(ValidationError);
    expect(() => requireObjectBody(body)).toThrow('Request body must be a JSON object');
  });
});

describe('checkFieldValue', () => {
  it.each([
    ['string', 'x', 'x'],
    ['text', '', ''],
    ['enum', 'draft', 'draft'],
    ['uuid', '123e4567-e89b-12d3-a456-426614174000', '123e4567-e89b-12d3-a456-426614174000'],
    ['number', 1.5, 1.5],
    ['integer', 3, 3],
    ['bigint', 9007199254740991, 9007199254740991],
    ['float', -2.5, -2.5],
    ['decimal', 10, 10],
    ['boolean', true, true],
    ['boolean', 1, true],
    ['bool', 0, false],
    ['date', '2026-01-02', '2026-01-02'],
    ['datetime', '2026-01-02T03:04:05Z', '2026-01-02T03:04:05Z'],
    ['json', { a: [1] }, { a: [1] }],
    ['json', [1, 2], [1, 2]],
    ['reference', 'r1', 'r1'],
    ['string', null, null],
  ] as const)('%s accepts %j', (type, value, expected) => {
    expect(checkFieldValue('f', type, value)).toEqual(expected);
  });

  it.each([
    ['string', { a: 1 }],
    ['string', [1]],
    ['string', 1],
    ['uuid', 'u1'],
    ['number', '1'],
    ['number', Number.NaN],
    ['integer', 1.5],
    ['boolean', 'true'],
    ['boolean', 2],
    ['date', 'not a date'],
    ['date', 5],
    ['reference', { a: 1 }],
  ] as const)('%s rejects %j with a 400 naming the field', (type, value) => {
    expect(() => checkFieldValue('f', type, value)).toThrow(ValidationError);
    try {
      checkFieldValue('f', type, value);
    } catch (err) {
      expect(err).toMatchObject({ statusCode: 400, details: { field: 'f', expected: type } });
    }
  });
});

describe('typed writes and list filters', () => {
  const entity = {
    name: 'todo',
    description: 't',
    module: 'tasks',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'done', type: 'boolean', required: false },
      { name: 'rank', type: 'integer', required: false },
    ],
  };
  const capability = {
    input: [
      { name: 'title', type: 'string', required: true },
      { name: 'done', type: 'boolean', required: false },
      { name: 'rank', type: 'integer', required: false },
    ],
    output: [],
  };

  it('the write plan carries the column types of writable fields', () => {
    expect(capabilityWritePlan(entity, capability, 'update').types).toEqual({ title: 'string', done: 'boolean', rank: 'integer' });
  });

  it('pickWritableInput rejects a wrongly typed value and coerces 1/0 booleans', () => {
    const plan = capabilityWritePlan(entity, capability, 'update');
    expect(() => pickWritableInput({ title: ['x'] }, plan)).toThrow(ValidationError);
    expect(pickWritableInput({ done: 0, rank: 2 }, plan)).toEqual({ done: false, rank: 2 });
  });

  it('parseListQuery converts filter strings to the column type', () => {
    const plan = listQueryPlan(entity, capability);
    expect(plan.types).toEqual({ title: 'string', done: 'boolean', rank: 'integer' });
    expect(parseListQuery({ done: 'true', rank: '3', title: '42' }, plan).filters).toEqual({ done: true, rank: 3, title: '42' });
    expect(parseListQuery({ done: '0' }, plan).filters).toEqual({ done: false });
  });

  it.each([[{ done: 'maybe' }, 'done'], [{ rank: 'abc' }, 'rank'], [{ rank: '1.5' }, 'rank']])(
    'parseListQuery rejects %j with a 400 naming the field',
    (query, field) => {
      expect(() => parseListQuery(query, listQueryPlan(entity, capability))).toThrow(ValidationError);
      try {
        parseListQuery(query, listQueryPlan(entity, capability));
      } catch (err) {
        expect(err).toMatchObject({ details: { field } });
      }
    },
  );
});

describe('list page size cap', () => {
  const plan = { entity: 'todo', filterable: [], sortable: ['id'], types: {} };

  it('is 1000 and exported', () => {
    expect(DEFAULT_MAX_LIMIT).toBe(1000);
    expect(runtime.DEFAULT_MAX_LIMIT).toBe(1000);
  });

  it('accepts limit up to the cap', () => {
    expect(parseListQuery({ limit: '1000' }, plan).limit).toBe(1000);
  });

  it('rejects a larger limit with a 400 naming the field and the cap', () => {
    expect(() => parseListQuery({ limit: '1001' }, plan)).toThrow(ValidationError);
    try {
      parseListQuery({ limit: '1001' }, plan);
    } catch (err) {
      expect(err).toMatchObject({ statusCode: 400, details: { field: 'limit', max: 1000 } });
    }
  });

  it('parsePaginationParam enforces an explicit maximum', () => {
    expect(parsePaginationParam('5', 'limit', 50, 10)).toBe(5);
    expect(() => parsePaginationParam('11', 'limit', 50, 10)).toThrow(ValidationError);
  });
});
