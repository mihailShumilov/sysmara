/**
 * Characterization tests for capability naming conventions.
 *
 * Four modules independently infer behaviour from a capability name:
 *   - generators/server-entry.ts  (route in the generated server.ts)
 *   - cli/commands/start.ts       (route registered by `sysmara start` + handler operation)
 *   - scaffold/generators-impl.ts (operation of the implement-mode handler)
 *   - sysmara-orm/orm.ts          (operation logged by `SysmaraORM.capability()`)
 *
 * The CONVENTIONS table pins what each module does TODAY, drift included.
 * The `it.fails` tests at the bottom assert the desired agreement between
 * modules; they flip to passing once inference is unified.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import { generateCapabilityImpl } from '../../src/scaffold/generators-impl.js';
import { commandStart, createCapabilityHandler } from '../../src/cli/commands/start.js';
import { SysmaraServer } from '../../src/runtime/server.js';
import { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import type {
  CapabilitySpec,
  EntitySpec,
  HandlerContext,
  SysmaraConfig,
  SystemSpecs,
} from '../../src/types/index.js';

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
  ['update_post', 'PUT /posts/:id', 'PUT /posts/:id', 'update(post)', 'update', 'update'],
  ['edit_post', 'PUT /posts/:id', 'PUT /posts/:id', 'update(post)', 'update', 'update'],
  ['modify_post', 'PUT /posts/:id', 'PUT /posts/:id', 'update(post)', 'update', 'update'],
  ['assign_post', 'PATCH /posts/:id', 'PATCH /posts/:id', 'findById(post) + update(post,assigned)', 'status:assigned', 'select'],
  ['complete_post', 'PATCH /posts/:id', 'PATCH /posts/:id', 'findById(post) + update(post,completed)', 'status:completed', 'select'],
  ['delete_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'delete(post)', 'delete', 'delete'],
  ['remove_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'delete(post)', 'delete', 'delete'],
  ['deactivate_post', 'DELETE /posts/:id', 'DELETE /posts/:id', 'delete(post)', 'delete', 'delete'],
  ['publish_post', 'PATCH /posts/:id/publish', 'POST /publish-post', 'findById(post) + update(post,published)', 'status:published', 'select'],
  ['archive_post', 'PATCH /posts/:id/archive', 'POST /archive-post', 'findById(post) + update(post,archived)', 'status:archived', 'select'],
  ['approve_post', 'PATCH /posts/:id/approve', 'POST /approve-post', 'findById(post) + update(post,approved)', 'status:approved', 'select'],
  ['reject_post', 'PATCH /posts/:id/reject', 'POST /reject-post', 'findById(post) + update(post,rejected)', 'status:rejected', 'select'],
  ['submit_post', 'PATCH /posts/:id/submit', 'POST /submit-post', 'findById(post) + update(post,submitted)', 'status:submitted', 'select'],
  ['submit_post_for_review', 'PATCH /posts/:id/submit', 'POST /submit-post-for-review', 'findById(post) + update(post,in_review)', 'status:in_review', 'select'],
  ['moderate_post', 'PATCH /posts/:id/moderate', 'POST /moderate-post', 'findById(post) + update(post,moderated)', 'status:moderated', 'select'],
  ['flag_post', 'PATCH /posts/:id/flag', 'POST /flag-post', 'findById(post) + update(post,flagged)', 'status:flagged', 'select'],
  ['unflag_post', 'POST /unflag-post', 'POST /unflag-post', 'findById(post) + update(post,approved)', 'status:approved', 'select'],
  ['suspend_post', 'PATCH /posts/:id/suspend', 'POST /suspend-post', 'findById(post) + update(post,suspended)', 'status:suspended', 'select'],
  ['activate_post', 'PATCH /posts/:id/activate', 'POST /activate-post', 'findById(post) + update(post,active)', 'status:active', 'select'],
  ['close_post', 'PATCH /posts/:id/close', 'POST /close-post', 'findById(post) + update(post,closed)', 'status:closed', 'select'],
  ['reopen_post', 'PATCH /posts/:id/reopen', 'POST /reopen-post', 'findById(post) + update(post,open)', 'status:open', 'select'],
  ['cancel_post', 'PATCH /posts/:id/cancel', 'POST /cancel-post', 'findById(post) + update(post,cancelled)', 'status:cancelled', 'select'],
  ['verify_post', 'PATCH /posts/:id/verify', 'POST /verify-post', 'findById(post) + update(post,verified)', 'status:verified', 'select'],
  ['block_post', 'POST /block-post', 'POST /block-post', 'findById(post) + update(post,blocked)', 'status:blocked', 'select'],
  ['unblock_post', 'POST /unblock-post', 'POST /unblock-post', 'findById(post) + update(post,active)', 'status:active', 'select'],
  ['ban_post', 'PATCH /posts/:id/ban', 'POST /ban-post', 'findById(post)', 'read', 'select'],
  ['unban_post', 'PATCH /posts/:id/unban', 'POST /unban-post', 'findById(post)', 'read', 'select'],
  ['lock_post', 'PATCH /posts/:id/lock', 'POST /lock-post', 'findById(post)', 'read', 'select'],
  ['unlock_post', 'PATCH /posts/:id/unlock', 'POST /unlock-post', 'findById(post)', 'read', 'select'],
  ['pin_post', 'PATCH /posts/:id/pin', 'POST /pin-post', 'findById(post)', 'read', 'select'],
  ['unpin_post', 'PATCH /posts/:id/unpin', 'POST /unpin-post', 'findById(post)', 'read', 'select'],
  ['feature_post', 'PATCH /posts/:id/feature', 'POST /feature-post', 'findById(post)', 'read', 'select'],
  ['unfeature_post', 'PATCH /posts/:id/unfeature', 'POST /unfeature-post', 'findById(post)', 'read', 'select'],
  ['hide_post', 'PATCH /posts/:id/hide', 'POST /hide-post', 'findById(post)', 'read', 'select'],
  ['unhide_post', 'PATCH /posts/:id/unhide', 'POST /unhide-post', 'findById(post)', 'read', 'select'],
  ['tag_post', 'POST /posts/:id/tag', 'POST /tag-post', 'create(post_tag)', 'associate', 'select'],
  ['untag_post', 'POST /posts/:id/untag', 'POST /untag-post', 'delete(post_tag)', 'dissociate', 'select'],
  ['link_post', 'POST /posts/:id/link', 'POST /link-post', 'create(post_tag)', 'associate', 'select'],
  ['unlink_post', 'POST /posts/:id/unlink', 'POST /unlink-post', 'delete(post_tag)', 'dissociate', 'select'],
  ['invite_post', 'POST /posts/:id/invite', 'POST /invite-post', 'create(post_tag)', 'associate', 'select'],
  ['kick_post', 'POST /posts/:id/kick', 'POST /kick-post', 'delete(post_tag)', 'dissociate', 'select'],
  ['frobnicate_post', 'POST /frobnicate-post', 'POST /frobnicate-post', 'findById(post)', 'read', 'select'],
  ['addendum_post', 'POST /addendum-post', 'POST /addendum-post', 'findById(post)', 'read', 'insert'],
  ['create_status', 'POST /status', 'POST /status', 'create(status)', 'create', 'insert'],
  ['create_widget', 'POST /resources', 'POST /resources', 'create(unknown)', 'create', 'throws'],
  ['ping', 'POST /ping', 'POST /ping', 'findById(unknown)', 'read', 'throws'],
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

/** Classifies an implement-mode handler by the operation comment it emits. */
function implOperation(source: string): string {
  const status = /Status transition: set \w+\.status to '(\w+)'/.exec(source);
  if (status) return `status:${status[1] ?? ''}`;
  if (/\/\/ Create association record/.test(source)) return 'associate';
  if (/\/\/ Remove association record/.test(source)) return 'dissociate';
  if (/\/\/ Create \w+ using ORM/.test(source)) return 'create';
  if (/\/\/ Find \w+ by ID/.test(source)) return 'read';
  if (/\/\/ List \w+ records/.test(source)) return 'list';
  if (/\/\/ Update \w+/.test(source)) return 'update';
  if (/\/\/ Delete \w+/.test(source)) return 'delete';
  return 'unknown';
}

/** Runs a `createCapabilityHandler` handler against a recording fake ORM. */
async function handlerCalls(cap: CapabilitySpec, specs: SystemSpecs): Promise<string> {
  const calls: string[] = [];
  const fakeOrm = {
    repository: (entity: string) => ({
      create: async (data: unknown) => { calls.push(`create(${entity})`); return data; },
      findById: async () => { calls.push(`findById(${entity})`); return { id: '1' }; },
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
    body: {},
    actor: { id: 'tester', roles: [], attributes: {} },
    capability: cap.name,
  };
  await createCapabilityHandler(cap, fakeOrm, specs)(ctx);
  return calls.join(' + ');
}

/** Maps a scaffold operation to the SQL operation it performs. */
function sqlOperationFor(implOp: string): string {
  if (implOp === 'create' || implOp === 'associate') return 'insert';
  if (implOp === 'read' || implOp === 'list') return 'select';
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
  const entry = generateServerEntry(specs).content;
  serverEntryRoutes = new Map();
  for (const m of entry.matchAll(/^ {2}server\.(\w+)\('([^']+)', '([^']+)', handle\w+\);$/gm)) {
    serverEntryRoutes.set(m[3] ?? '', `${(m[1] ?? '').toUpperCase()} ${m[2] ?? ''}`);
  }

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

describe('capability conventions (characterization of current behaviour)', () => {
  it('the table covers every capability exactly once', () => {
    const names = CONVENTIONS.map(([name]) => name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(CONVENTIONS)('generateServerEntry routes %s to %s', (name, route) => {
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
    expect(implOperation(generateCapabilityImpl(makeCapability(name), specs))).toBe(implOp);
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
    const toImpl = (calls: string): string => {
      const status = /update\(\w+,(\w+)\)/.exec(calls);
      if (status) return `status:${status[1] ?? ''}`;
      if (calls === 'create(post_tag)') return 'associate';
      if (calls === 'delete(post_tag)') return 'dissociate';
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

describe('capability conventions (desired agreement, currently broken)', () => {
  // BUG: cli/commands/start.ts inferRoute (~line 42) lacks the status-verb and
  // association-verb branches that generators/server-entry.ts inferRoute has,
  // so e.g. publish_post is POST /publish-post under `sysmara start` but
  // PATCH /posts/:id/publish in the generated server.ts.
  it.fails('commandStart registers the same route as generateServerEntry for every capability', () => {
    for (const [name] of CONVENTIONS) {
      expect(startRoutes.get(name), name).toBe(serverEntryRoutes.get(name));
    }
  });

  // BUG: sysmara-orm/orm.ts inferOperation (~line 371) only knows create/update/delete
  // prefixes (without the trailing underscore), so status transitions, associations
  // and dissociations are logged as `select`, and `addendum_post` as `insert`.
  it.fails('SysmaraORM.capability() operation matches the implement-mode scaffold operation', () => {
    for (const [name, , , , implOp, ormOp] of CONVENTIONS) {
      if (ormOp === 'throws') continue;
      expect(ormOp, name).toBe(sqlOperationFor(implOp));
    }
  });

  // BUG: server-entry routes ban_/unban_/lock_/unlock_/pin_/unpin_/feature_/unfeature_/
  // hide_/unhide_ as PATCH status transitions, but the shared inferOperation copies
  // (start.ts:78, generators-impl.ts:23) fall back to `read`, so the PATCH handler
  // only reads the record. Conversely unflag_/block_/unblock_ are status transitions
  // whose server-entry route is the POST /<name> fallback.
  it.fails('every PATCH /:id/<verb> route in server-entry is backed by a status-transition handler', () => {
    for (const [name, route, , , implOp] of CONVENTIONS) {
      if (/^PATCH \/\w+\/:id\/\w+$/.test(route)) {
        expect(implOp, name).toMatch(/^status:/);
      }
    }
  });
});
