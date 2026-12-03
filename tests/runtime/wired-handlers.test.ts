/**
 * Runtime side of the capability wiring: the handlers `sysmara start` serves
 * from `buildWiring`, and the registration a generated app performs with its
 * generated route table and handler modules.
 */
import { describe, it, expect, vi } from 'vitest';
import { buildWiring } from '../../src/model/wiring.js';
import {
  createWiredHandler,
  registerCapabilityRoutes,
  registerWiredHandlers,
  transitionUpdate,
} from '../../src/runtime/auto-handlers.js';
import { SysmaraServer } from '../../src/runtime/server.js';
import { InvariantViolationError, NotImplementedError } from '../../src/runtime/errors.js';
import type { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import type { CapabilitySpec, HandlerContext, PolicySpec, SystemSpecs } from '../../src/types/index.js';

function makeCap(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: name,
    module: 'content',
    entities: ['post'],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makePolicy(name: string, overrides: Partial<PolicySpec> = {}): PolicySpec {
  return {
    name,
    description: name,
    actor: 'user',
    capabilities: [],
    conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'editor' }],
    effect: 'allow',
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'post',
        description: 'post',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
          { name: 'secret', type: 'string', required: false },
        ],
      },
      {
        name: 'post_tag',
        description: 'link',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'post_id', type: 'string', required: true },
          { name: 'tag', type: 'string', required: false },
        ],
      },
    ],
    capabilities: [
      makeCap('create_post', {
        policies: ['editors', 'ghost_policy'],
        input: [{ name: 'title', type: 'string', required: true }, { name: 'nope', type: 'string', required: false }],
        output: [{ name: 'id', type: 'string', required: true }],
      }),
      makeCap('publish_post'),
      makeCap('tag_post', { entities: ['post', 'post_tag'], input: [{ name: 'tag', type: 'string', required: false }], output: [{ name: 'tag', type: 'string', required: false }] }),
      makeCap('show_post', { operation: 'read', route: { method: 'GET', path: '/p/:slug' } }),
      makeCap('rebuild_index', { entities: [] }),
    ],
    policies: [makePolicy('zeta'), makePolicy('editors'), makePolicy('Alpha')],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

function wiringOf(specs: SystemSpecs, name: string) {
  const found = buildWiring(specs).capabilities.find((w) => w.capability === name);
  if (!found) throw new Error(`no wiring for ${name}`);
  return found;
}

describe('transitionUpdate', () => {
  it('sets the wired field to its target', () => {
    expect(transitionUpdate({ transition: { field: 'review-state', to: 'closed' } })).toEqual({ 'review-state': 'closed' });
  });

  it('falls back to status: updated without a transition', () => {
    expect(transitionUpdate({ transition: null })).toEqual({ status: 'updated' });
  });
});

describe('createWiredHandler', () => {
  it('answers 501 for a custom capability', async () => {
    const handler = createWiredHandler(wiringOf(makeSpecs(), 'rebuild_index'), {} as SysmaraORM);
    const ctx: HandlerContext = { params: {}, query: {}, body: null, actor: { id: 'a', roles: [], attributes: {} }, capability: 'rebuild_index' };
    await expect(handler(ctx)).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('route registration', () => {
  function serverSpy(): { server: SysmaraServer; calls: string[] } {
    const server = new SysmaraServer({ port: 0 });
    const calls: string[] = [];
    vi.spyOn(server, 'route').mockImplementation((method, path, capability) => {
      calls.push(`${method} ${path} ${capability}`);
      return server;
    });
    return { server, calls };
  }

  it('registerCapabilityRoutes registers the wiring route table', () => {
    const specs = makeSpecs();
    const { server, calls } = serverSpy();
    const routes = registerCapabilityRoutes(server, specs, {} as SysmaraORM);
    expect(routes).toEqual(buildWiring(specs).routes);
    expect(calls).toEqual(routes.map((r) => `${r.method} ${r.path} ${r.capability}`));
  });

  it('registerWiredHandlers injects the ORM once per module and registers every route', async () => {
    const { server, calls } = serverSpy();
    const orm = {} as SysmaraORM;
    const setOrm = vi.fn();
    const handle = vi.fn(() => Promise.resolve('ok'));
    const routes = buildWiring(makeSpecs()).routes.slice(0, 2);
    const handlers = Object.fromEntries(routes.map((r) => [r.capability, { handle, setOrm }]));
    expect(registerWiredHandlers(server, routes, handlers, orm)).toEqual(routes);
    expect(setOrm).toHaveBeenCalledTimes(2);
    expect(setOrm).toHaveBeenCalledWith(orm);
    expect(calls).toHaveLength(2);
  });

  it('registerWiredHandlers refuses a route without a handler module', () => {
    const { server } = serverSpy();
    const routes = [{ method: 'GET' as const, path: '/x', capability: 'toString' }];
    expect(() => registerWiredHandlers(server, routes, {}, {} as SysmaraORM)).toThrow(
      'No handler module for capability "toString". Run "sysmara build"',
    );
  });
});

describe('createWiredHandler invariants', () => {
  const inv = (name: string, entity: string) => ({ name, description: name, entity, rule: 'r', severity: 'error' as const, enforcement: 'runtime' as const });
  const specs = makeSpecs({
    invariants: [inv('title_not_empty', 'post'), inv('tag_not_empty', 'post_tag')],
    capabilities: [
      makeCap('create_post', { input: [{ name: 'title', type: 'string', required: true }], invariants: ['title_not_empty'] }),
      makeCap('update_post', { input: [{ name: 'title', type: 'string', required: false }], invariants: ['title_not_empty'] }),
      makeCap('publish_post', { invariants: ['title_not_empty'] }),
      makeCap('tag_post', { entities: ['post', 'post_tag'], input: [{ name: 'tag', type: 'string', required: false }], invariants: ['tag_not_empty'] }),
    ],
    policies: [],
  });
  const seen: Array<[string, Record<string, unknown>]> = [];
  const invariants = {
    title_not_empty: (r: Record<string, unknown>) => {
      seen.push(['title_not_empty', r]);
      return r.title === '' ? { invariant: 'title_not_empty', message: 'Title must not be empty', severity: 'error' as const } : null;
    },
    tag_not_empty: (r: Record<string, unknown>) => {
      seen.push(['tag_not_empty', r]);
      return r.tag === '' ? { invariant: 'tag_not_empty', message: 'Tag must not be empty', severity: 'error' as const } : null;
    },
  };

  function fakeOrm(stored: Record<string, unknown>): { orm: SysmaraORM; writes: string[] } {
    const writes: string[] = [];
    const repo = {
      findById: (id: string) => Promise.resolve(id === stored.id ? { ...stored } : null),
      create: (data: Record<string, unknown>) => {
        writes.push('create');
        return Promise.resolve({ id: 'new', ...data });
      },
      update: (id: string, data: Record<string, unknown>) => {
        writes.push('update');
        return Promise.resolve({ ...stored, id, ...data });
      },
    };
    return { orm: { repository: () => repo } as unknown as SysmaraORM, writes };
  }

  const ctx = (overrides: Partial<HandlerContext>): HandlerContext => ({
    params: {}, query: {}, body: {}, actor: { id: 'a', roles: [], attributes: {} }, capability: 'x', ...overrides,
  });

  it('create checks the candidate (with defaults) before writing; a violation is 422 and nothing is written', async () => {
    seen.length = 0;
    const { orm, writes } = fakeOrm({});
    const handler = createWiredHandler(wiringOf(specs, 'create_post'), orm, { invariants });
    await expect(handler(ctx({ body: { title: '' } }))).rejects.toMatchObject({ statusCode: 422, code: 'INVARIANT_VIOLATION' });
    expect(writes).toEqual([]);
    expect(seen).toEqual([['title_not_empty', { status: 'pending', title: '' }]]);
    await expect(handler(ctx({ body: { title: 'ok' } }))).resolves.toMatchObject({ title: 'ok' });
    expect(writes).toEqual(['create']);
  });

  it('update and transition check the stored record with the changes applied', async () => {
    seen.length = 0;
    const stored = { id: 'p1', title: 'Old', status: 'draft' };
    const { orm, writes } = fakeOrm(stored);
    const update = createWiredHandler(wiringOf(specs, 'update_post'), orm, { invariants });
    await expect(update(ctx({ params: { id: 'p1' }, body: { title: '' } }))).rejects.toBeInstanceOf(InvariantViolationError);
    expect(seen.at(-1)).toEqual(['title_not_empty', { id: 'p1', title: '', status: 'draft' }]);
    const publish = createWiredHandler(wiringOf(specs, 'publish_post'), orm, { invariants });
    await expect(publish(ctx({ params: { id: 'p1' } }))).resolves.toMatchObject({ status: 'published' });
    expect(seen.at(-1)).toEqual(['title_not_empty', { id: 'p1', title: 'Old', status: 'published' }]);
    expect(writes).toEqual(['update']);
  });

  it('associate checks the link row it would insert', async () => {
    seen.length = 0;
    const { orm, writes } = fakeOrm({ id: 'p1' });
    const tag = createWiredHandler(wiringOf(specs, 'tag_post'), orm, { invariants });
    await expect(tag(ctx({ params: { id: 'p1' }, body: { tag: '' } }))).rejects.toMatchObject({ details: { invariant: 'tag_not_empty' } });
    expect(seen).toEqual([['tag_not_empty', { tag: '', post_id: 'p1' }]]);
    expect(writes).toEqual([]);
  });

  it('checks nothing without validators (sysmara start)', async () => {
    const { orm, writes } = fakeOrm({});
    await expect(createWiredHandler(wiringOf(specs, 'create_post'), orm)(ctx({ body: { title: '' } }))).resolves.toMatchObject({ title: '' });
    expect(writes).toEqual(['create']);
  });
});
