/**
 * Characterization tests for capability naming conventions.
 *
 * Four modules consume capability semantics resolved by
 * model/capability-semantics.ts (`resolveCapability`):
 *   - compiler/wiring-compiler.ts (route table generated into app/generated/wiring)
 *   - cli/commands/start.ts       (route registered by `sysmara start` + handler operation)
 *   - scaffold/generators-impl.ts (operation of the implement-mode handler)
 *   - sysmara-orm/orm.ts          (operation logged by `SysmaraORM.capability()`)
 *
 * The CONVENTIONS table pins what each module does, and the agreement tests at
 * the bottom assert that they all agree with each other.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileWiring } from '../../src/compiler/wiring-compiler.js';
import { capabilityWiring } from '../../src/model/wiring.js';
import type { CapabilityWiring } from '../../src/model/wiring.js';
import { generateCapabilityImpl } from '../../src/scaffold/generators-impl.js';
import { commandStart } from '../../src/cli/commands/start.js';
import { createCapabilityHandler } from '../../src/runtime/auto-handlers.js';
import { SysmaraServer } from '../../src/runtime/server.js';
import { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import { NotImplementedError } from '../../src/runtime/errors.js';
import type {
  CapabilitySpec,
  EntitySpec,
  HandlerContext,
  SysmaraConfig,
  SystemSpecs,
} from '../../src/types/index.js';

// The table deliberately contains capabilities that collide (create_post/add_post/register_post
// all resolve to POST /posts, AX701), which `sysmara start` refuses to serve. These tests pin
// the per-module conventions, so start runs here with diagnostics reporting nothing.
vi.mock('../../src/diagnostics/engine.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/diagnostics/engine.js')>()),
  runDiagnostics: () => ({ timestamp: '', totalErrors: 0, totalWarnings: 0, totalInfo: 0, diagnostics: [] }),
}));

/**
 * [capability, server-entry route, start route, start handler repo calls,
 *  implement-mode scaffold operation, SysmaraORM.capability() operation]
 */
type Convention = [string, string, string, string, string, string];

// prettier-ignore
const CONVENTIONS: Convention[] = [
  ['create_post', 'POST /posts', 'POST /posts', 'create(post)', 'create', 'insert'],
  ['add_post', 'POST /posts', 'POST /posts', 'create(post)', 'create', 'insert'],
  ['register_post', 'POST /posts', 'POST /posts', 'create(post)', 'create', 'insert'],
  ['list_posts', 'GET /posts', 'GET /posts', 'findMany(post)', 'list', 'select'],
  ['get_all_posts', 'GET /posts', 'GET /posts', 'findMany(post)', 'list', 'select'],
  ['search_posts', 'GET /posts', 'GET /posts', 'findMany(post)', 'list', 'select'],
  ['get_post', 'GET /posts/:id', 'GET /posts/:id', 'findById(post)', 'read', 'select'],
  ['find_post', 'GET /posts/:id', 'GET /posts/:id', 'findById(post)', 'read', 'select'],
  ['fetch_post', 'GET /posts/:id', 'GET /posts/:id', 'findById(post)', 'read', 'select'],
  ['update_post', 'PUT /posts/:id', 'PUT /posts/:id', 'findById(post) + update(post)', 'update', 'update'],
  ['edit_post', 'PUT /posts/:id', 'PUT /posts/:id', 'findById(post) + update(post)', 'update', 'update'],
  ['modify_post', 'PUT /posts/:id', 'PUT /posts/:id', 'findById(post) + update(post)', 'update', 'update'],
  ['assign_post', 'PATCH /posts/:id/assign', 'PATCH /posts/:id/assign', 'findById(post) + update(post,assigned)', 'status:assigned', 'update'],
  ['complete_post', 'PATCH /posts/:id/complete', 'PATCH /posts/:id/complete', 'findById(post) + update(post,completed)', 'status:completed', 'update'],
  ['delete_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'findById(post) + delete(post)', 'delete', 'delete'],
  ['remove_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'findById(post) + delete(post)', 'delete', 'delete'],
  ['deactivate_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'findById(post) + delete(post)', 'delete', 'delete'],
  ['publish_post', 'PATCH /posts/:id/publish', 'PATCH /posts/:id/publish', 'findById(post) + update(post,published)', 'status:published', 'update'],
  ['archive_post', 'PATCH /posts/:id/archive', 'PATCH /posts/:id/archive', 'findById(post) + update(post,archived)', 'status:archived', 'update'],
  ['approve_post', 'PATCH /posts/:id/approve', 'PATCH /posts/:id/approve', 'findById(post) + update(post,approved)', 'status:approved', 'update'],
  ['reject_post', 'PATCH /posts/:id/reject', 'PATCH /posts/:id/reject', 'findById(post) + update(post,rejected)', 'status:rejected', 'update'],
  ['submit_post', 'PATCH /posts/:id/submit', 'PATCH /posts/:id/submit', 'findById(post) + update(post,submitted)', 'status:submitted', 'update'],
  ['submit_post_for_review', 'PATCH /posts/:id/submit', 'PATCH /posts/:id/submit', 'findById(post) + update(post,in_review)', 'status:in_review', 'update'],
  ['moderate_post', 'PATCH /posts/:id/moderate', 'PATCH /posts/:id/moderate', 'findById(post) + update(post,moderated)', 'status:moderated', 'update'],
  ['flag_post', 'PATCH /posts/:id/flag', 'PATCH /posts/:id/flag', 'findById(post) + update(post,flagged)', 'status:flagged', 'update'],
  ['unflag_post', 'PATCH /posts/:id/unflag', 'PATCH /posts/:id/unflag', 'findById(post) + update(post,approved)', 'status:approved', 'update'],
  ['suspend_post', 'PATCH /posts/:id/suspend', 'PATCH /posts/:id/suspend', 'findById(post) + update(post,suspended)', 'status:suspended', 'update'],
  ['activate_post', 'PATCH /posts/:id/activate', 'PATCH /posts/:id/activate', 'findById(post) + update(post,active)', 'status:active', 'update'],
  ['close_post', 'PATCH /posts/:id/close', 'PATCH /posts/:id/close', 'findById(post) + update(post,closed)', 'status:closed', 'update'],
  ['reopen_post', 'PATCH /posts/:id/reopen', 'PATCH /posts/:id/reopen', 'findById(post) + update(post,open)', 'status:open', 'update'],
  ['cancel_post', 'PATCH /posts/:id/cancel', 'PATCH /posts/:id/cancel', 'findById(post) + update(post,cancelled)', 'status:cancelled', 'update'],
  ['verify_post', 'PATCH /posts/:id/verify', 'PATCH /posts/:id/verify', 'findById(post) + update(post,verified)', 'status:verified', 'update'],
  ['block_post', 'PATCH /posts/:id/block', 'PATCH /posts/:id/block', 'findById(post) + update(post,blocked)', 'status:blocked', 'update'],
  ['unblock_post', 'PATCH /posts/:id/unblock', 'PATCH /posts/:id/unblock', 'findById(post) + update(post,active)', 'status:active', 'update'],
  ['ban_post', 'PATCH /posts/:id/ban', 'PATCH /posts/:id/ban', 'findById(post) + update(post,banned)', 'status:banned', 'update'],
  ['unban_post', 'PATCH /posts/:id/unban', 'PATCH /posts/:id/unban', 'findById(post) + update(post,active)', 'status:active', 'update'],
  ['lock_post', 'PATCH /posts/:id/lock', 'PATCH /posts/:id/lock', 'findById(post) + update(post,locked)', 'status:locked', 'update'],
  ['unlock_post', 'PATCH /posts/:id/unlock', 'PATCH /posts/:id/unlock', 'findById(post) + update(post,unlocked)', 'status:unlocked', 'update'],
  ['pin_post', 'PATCH /posts/:id/pin', 'PATCH /posts/:id/pin', 'findById(post) + update(post,pinned)', 'status:pinned', 'update'],
  ['unpin_post', 'PATCH /posts/:id/unpin', 'PATCH /posts/:id/unpin', 'findById(post) + update(post,unpinned)', 'status:unpinned', 'update'],
  ['feature_post', 'PATCH /posts/:id/feature', 'PATCH /posts/:id/feature', 'findById(post) + update(post,featured)', 'status:featured', 'update'],
  ['unfeature_post', 'PATCH /posts/:id/unfeature', 'PATCH /posts/:id/unfeature', 'findById(post) + update(post,unfeatured)', 'status:unfeatured', 'update'],
  ['hide_post', 'PATCH /posts/:id/hide', 'PATCH /posts/:id/hide', 'findById(post) + update(post,hidden)', 'status:hidden', 'update'],
  ['unhide_post', 'PATCH /posts/:id/unhide', 'PATCH /posts/:id/unhide', 'findById(post) + update(post,visible)', 'status:visible', 'update'],
  ['tag_post', 'POST /posts/:id/tag', 'POST /posts/:id/tag', 'findById(post) + create(post_tag)', 'associate', 'insert'],
  ['untag_post', 'POST /posts/:id/untag', 'POST /posts/:id/untag', 'findById(post) + findById(post_tag) + delete(post_tag)', 'dissociate', 'delete'],
  ['link_post', 'POST /posts/:id/link', 'POST /posts/:id/link', 'findById(post) + create(post_tag)', 'associate', 'insert'],
  ['unlink_post', 'POST /posts/:id/unlink', 'POST /posts/:id/unlink', 'findById(post) + findById(post_tag) + delete(post_tag)', 'dissociate', 'delete'],
  ['invite_post', 'POST /posts/:id/invite', 'POST /posts/:id/invite', 'findById(post) + create(post_tag)', 'associate', 'insert'],
  ['kick_post', 'POST /posts/:id/kick', 'POST /posts/:id/kick', 'findById(post) + findById(post_tag) + delete(post_tag)', 'dissociate', 'delete'],
  ['frobnicate_post', 'POST /frobnicate-post', 'POST /frobnicate-post', 'NOT_IMPLEMENTED', 'custom', 'select'],
  ['addendum_post', 'POST /addendum-post', 'POST /addendum-post', 'NOT_IMPLEMENTED', 'custom', 'select'],
  ['create_status', 'POST /status', 'POST /status', 'create(status)', 'create', 'insert'],
  ['create_widget', 'POST /resources', 'POST /resources', 'create(unknown)', 'create', 'throws'],
  ['ping', 'POST /ping', 'POST /ping', 'NOT_IMPLEMENTED', 'custom', 'throws'],
];

function entitiesFor(name: string): string[] {
  if (name === 'create_status') return ['status'];
  if (name === 'create_widget' || name === 'ping') return [];
  return ['post', 'post_tag'];
}

function makeCapability(name: string): CapabilitySpec {
  return {
    name,
    description: `Capability ${name}`,
    module: 'content',
    entities: entitiesFor(name),
    input: [],
    output: [],
    policies: [],
    invariants: [],
  };
}

function makeEntity(name: string): EntitySpec {
  return {
    name,
    description: `Entity ${name}`,
    module: 'content',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'status', type: 'string', required: false },
      // The link entity names its owner, so a dissociate can check the row belongs to the :id post
      ...(name === 'post_tag' ? [{ name: 'post_id', type: 'string', required: false }] : []),
    ],
  };
}

function makeSpecs(): SystemSpecs {
  return {
    entities: [makeEntity('post'), makeEntity('post_tag'), makeEntity('status')],
    capabilities: CONVENTIONS.map(([name]) => makeCapability(name)),
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
  };
}

function makeConfig(overrides: Partial<SysmaraConfig> = {}): SysmaraConfig {
  return {
    name: 'conventions',
    version: '0.0.0',
    specDir: 'system',
    appDir: 'app',
    frameworkDir: '.framework',
    generatedDir: 'app/generated',
    port: 0,
    host: '127.0.0.1',
    logLevel: 'error',
    database: { adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' },
    ...overrides,
  };
}

/**
 * Classifies an implement-mode handler by the runtime helpers its body calls;
 * a transition's target value is the one in its generated wiring.
 */
function implOperation(source: string, wiring: CapabilityWiring): string {
  if (source.includes('transitionUpdate(wiring)')) return `status:${wiring.transition?.to ?? ''}`;
  if (source.includes('throw new NotImplementedError')) return 'custom';
  if (source.includes('pickAssociationInput(ctx, wiring.associationPlan)')) return 'associate';
  if (source.includes('resolveDissociationId(ctx, wiring.associationPlan')) return 'dissociate';
  if (source.includes('pickWritableInput(input, wiring.createPlan)')) return 'create';
  if (source.includes('const { record: result } = await authorizeRecord(')) return 'read';
  if (source.includes('parseListQuery(ctx.query, wiring.listPlan)')) return 'list';
  if (source.includes('pickWritableInput(ctx.body, wiring.updatePlan)')) return 'update';
  if (source.includes('await repo.delete(id);')) return 'delete';
  return 'unknown';
}

/** The generated route table (`wiring/index.ts`), parsed from its source: capability → `METHOD /path`. */
function generatedRouteTable(specs: SystemSpecs): Map<string, string> {
  const index = compileWiring(specs).find((f) => f.path === 'wiring/index.ts')?.content ?? '';
  const routes = new Map<string, string>();
  for (const m of index.matchAll(/"capability": "([^"]+)",\n\s+"method": "(\w+)",\n\s+"path": "([^"]+)",/g)) {
    routes.set(m[1] ?? '', `${m[2] ?? ''} ${m[3] ?? ''}`);
  }
  return routes;
}

/** Runs a `createCapabilityHandler` handler against a recording fake ORM. */
async function handlerCalls(cap: CapabilitySpec, specs: SystemSpecs): Promise<string> {
  const calls: string[] = [];
  const fakeOrm = {
    repository: (entity: string) => ({
      create: async (data: unknown) => { calls.push(`create(${entity})`); return data; },
      findById: async () => { calls.push(`findById(${entity})`); return { id: '1', post_id: '1' }; },
      findMany: async () => { calls.push(`findMany(${entity})`); return []; },
      update: async (_id: string, data: Record<string, unknown>) => {
        const status = typeof data.status === 'string' ? `,${data.status}` : '';
        calls.push(`update(${entity}${status})`);
        return data;
      },
      delete: async () => { calls.push(`delete(${entity})`); },
    }),
  } as unknown as SysmaraORM;
  const ctx: HandlerContext = {
    params: { id: '1' },
    query: {},
    // `id` in the body names the association row a dissociate removes.
    body: { id: '1' },
    actor: { id: 'tester', roles: [], attributes: {} },
    capability: cap.name,
  };
  try {
    await createCapabilityHandler(cap, fakeOrm, specs)(ctx);
  } catch (err) {
    // Custom capabilities are not auto-served: no repository call, 501 NOT_IMPLEMENTED
    if (err instanceof NotImplementedError) return 'NOT_IMPLEMENTED';
    throw err;
  }
  return calls.join(' + ');
}

/** Maps a scaffold operation to the SQL operation it performs. */
function sqlOperationFor(implOp: string): string {
  if (implOp === 'create' || implOp === 'associate') return 'insert';
  // SysmaraORM.capability() is a trusted path: it still runs a custom capability as a select
  if (implOp === 'read' || implOp === 'list' || implOp === 'custom') return 'select';
  if (implOp === 'update' || implOp.startsWith('status:')) return 'update';
  if (implOp === 'delete' || implOp === 'dissociate') return 'delete';
  return implOp;
}

const specs = makeSpecs();
let dir: string;
let serverEntryRoutes: Map<string, string>;
let startRoutes: Map<string, string>;
let orm: SysmaraORM;

beforeAll(async () => {
  serverEntryRoutes = generatedRouteTable(specs);

  dir = await mkdtemp(join(tmpdir(), 'sysmara-conventions-'));
  await mkdir(join(dir, 'system'));
  // YAML is a superset of JSON, so JSON arrays are valid spec files.
  await writeFile(join(dir, 'system', 'capabilities.yaml'), JSON.stringify(specs.capabilities));
  await writeFile(join(dir, 'system', 'entities.yaml'), JSON.stringify(specs.entities));

  // Stub the listener: commandStart builds a real SysmaraServer, but never binds a port.
  const startSpy = vi.spyOn(SysmaraServer.prototype, 'start').mockResolvedValue(undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await commandStart(dir, makeConfig());
  const started = startSpy.mock.contexts[0];
  if (!(started instanceof SysmaraServer)) throw new Error('commandStart did not start a server');
  startRoutes = new Map(started.getRouteSpecs().map((r) => [r.capability, `${r.method} ${r.path}`]));
  await started.stop();

  orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
  await orm.connect();
  await orm.applySchema();
});

afterAll(async () => {
  await orm.disconnect();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('capability conventions (per-module behaviour)', () => {
  it('the table covers every capability exactly once', () => {
    const names = CONVENTIONS.map(([name]) => name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(CONVENTIONS)('the generated route table routes %s to %s', (name, route) => {
    expect(serverEntryRoutes.get(name)).toBe(route);
  });

  it.each(CONVENTIONS)('commandStart routes %s (server-entry: %s) to %s', (name, _se, route) => {
    expect(startRoutes.get(name)).toBe(route);
  });

  it('commandStart registers only the built-in routes besides capability routes', () => {
    expect(startRoutes.get('system:health')).toBe('GET /health');
    expect(startRoutes.get('system:routes')).toBe('GET /_sysmara/routes');
    expect(startRoutes.size).toBe(CONVENTIONS.length + 2);
  });

  it.each(CONVENTIONS)('createCapabilityHandler for %s calls the expected repository methods', async (name, _se, _st, calls) => {
    expect(await handlerCalls(makeCapability(name), specs)).toBe(calls);
  });

  it.each(CONVENTIONS)('generateCapabilityImpl for %s emits the expected operation', (name, _se, _st, _calls, implOp) => {
    const cap = makeCapability(name);
    expect(implOperation(generateCapabilityImpl(cap, specs), capabilityWiring(cap, specs))).toBe(implOp);
  });

  it.each(CONVENTIONS.filter((row) => row[5] !== 'throws'))(
    'SysmaraORM.capability(%s) logs the expected operation',
    async (name, _se, _st, _calls, _impl, ormOp) => {
      // update/delete on a missing row throw NotFoundError, so make sure row `x` exists
      const posts = orm.repository<Record<string, unknown>>('post', 'create_post');
      if ((await posts.findById('x')) === null) await posts.create({ id: 'x' });
      await orm.capability(name, ormOp === 'update' ? { id: 'x', status: 'edited' } : { id: 'x' });
      const log = orm.getOperationLog();
      const last = log[log.length - 1];
      expect(last?.capability).toBe(name);
      expect(last?.sql_template).toMatch(/^-- capability:/);
      expect(last?.operation).toBe(ormOp);
    },
  );

  it.each(CONVENTIONS.filter((row) => row[5] === 'throws'))(
    'SysmaraORM.capability(%s) throws because the capability has no entities',
    async (name) => {
      await expect(orm.capability(name, { id: 'x' })).rejects.toThrow(`Capability "${name}" has no entities defined.`);
    },
  );

  it('start handler operation agrees with implement-mode scaffold operation', () => {
    const toImpl = (recorded: string): string => {
      if (recorded === 'NOT_IMPLEMENTED') return 'custom';
      // Record-targeting handlers load the target record first (for resource.* policies).
      const calls = recorded.replace(/^findById\(\w+\) \+ /, '');
      const status = /update\(\w+,(\w+)\)/.exec(calls);
      if (status) return `status:${status[1] ?? ''}`;
      if (calls === 'create(post_tag)') return 'associate';
      // A dissociate loads the link row to check it belongs to the :id target.
      if (calls === 'findById(post_tag) + delete(post_tag)') return 'dissociate';
      if (calls.startsWith('create(')) return 'create';
      if (calls.startsWith('findMany(')) return 'list';
      if (calls.startsWith('findById(')) return 'read';
      if (calls.startsWith('update(')) return 'update';
      if (calls.startsWith('delete(')) return 'delete';
      return calls;
    };
    for (const [name, , , calls, implOp] of CONVENTIONS) {
      expect(toImpl(calls), name).toBe(implOp);
    }
  });
});

describe('capability conventions (agreement between modules)', () => {
  it('commandStart registers the same route as the generated route table for every capability', () => {
    for (const [name] of CONVENTIONS) {
      expect(startRoutes.get(name), name).toBe(serverEntryRoutes.get(name));
    }
  });

  it('SysmaraORM.capability() operation matches the implement-mode scaffold operation', () => {
    for (const [name, , , , implOp, ormOp] of CONVENTIONS) {
      if (ormOp === 'throws') continue;
      expect(ormOp, name).toBe(sqlOperationFor(implOp));
    }
  });

  it('every PATCH /:id/<verb> route in the generated route table is backed by a status-transition handler', () => {
    for (const [name, route, , , implOp] of CONVENTIONS) {
      if (/^PATCH \/\w+\/:id\/\w+$/.test(route)) {
        expect(implOp, name).toMatch(/^status:/);
      }
    }
  });
});
