import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SysmaraRepository, resolveInvariantsChecked } from '../../../../src/database/adapters/sysmara-orm/repository.js';
import { SysmaraORM } from '../../../../src/database/adapters/sysmara-orm/orm.js';
import { OperationLog } from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import { InMemoryDriver, SqliteDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import type { DatabaseDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import { generateSchema } from '../../../../src/database/adapters/sysmara-orm/schema-generator.js';
import type { CapabilitySpec, SystemSpecs } from '../../../../src/types/index.js';
import { NotFoundError } from '../../../../src/runtime/errors.js';

interface Todo {
  id: string;
  title: string;
  status: string;
}

function makeCapability(overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name: 'manage_todos',
    description: 'x',
    module: 'tasks',
    entities: ['todo'],
    input: [],
    output: [],
    policies: [],
    invariants: ['todo_title_not_empty', 'other_entity_rule'],
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'todo',
        description: 'x',
        module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
        ],
      },
    ],
    capabilities: [makeCapability()],
    policies: [],
    invariants: [
      { name: 'todo_title_not_empty', description: 'x', entity: 'todo', rule: 'title must not be empty', severity: 'error', enforcement: 'runtime' },
      { name: 'other_entity_rule', description: 'x', entity: 'project', rule: 'x', severity: 'error', enforcement: 'runtime' },
    ],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

const drivers: Array<[string, () => DatabaseDriver]> = [
  ['in-memory', () => new InMemoryDriver('sqlite')],
  ['sqlite', () => new SqliteDriver(':memory:')],
];

describe.each(drivers)('SysmaraRepository on the %s driver', (_name, makeDriver) => {
  const specs = makeSpecs();
  let driver: DatabaseDriver;
  let log: OperationLog;
  let repo: SysmaraRepository<Todo>;

  beforeEach(async () => {
    driver = makeDriver();
    await driver.connect();
    await driver.exec(generateSchema(specs, 'sqlite'));
    log = new OperationLog();
    repo = new SysmaraRepository<Todo>('todo', makeCapability(), specs, log, driver);
  });

  afterEach(async () => {
    await driver.disconnect();
  });

  async function seed(): Promise<void> {
    await repo.create({ id: 't1', title: 'b', status: 'open' });
    await repo.create({ id: 't2', title: 'a', status: 'done' });
    await repo.create({ id: 't3', title: 'c', status: 'open' });
  }

  it('create returns the stored row', async () => {
    const created = await repo.create({ id: 't1', title: 'Write tests', status: 'open' });
    expect(created).toMatchObject({ id: 't1', title: 'Write tests', status: 'open' });
  });

  it('create without an id generates a UUID and returns the stored row', async () => {
    const created = await repo.create({ title: 'No id', status: 'open' });
    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await repo.findById(created.id)).toMatchObject({ id: created.id, title: 'No id' });
  });

  it('create keeps a caller-supplied id', async () => {
    expect((await repo.create({ id: 'mine', title: 'x', status: 'open' })).id).toBe('mine');
  });

  it('findById returns the row or null', async () => {
    await seed();
    expect(await repo.findById('t2')).toMatchObject({ id: 't2', title: 'a' });
    expect(await repo.findById('missing')).toBeNull();
  });

  it('findOne returns the first match or null', async () => {
    await seed();
    expect(await repo.findOne({ status: 'open' })).toMatchObject({ id: 't1' });
    expect(await repo.findOne({ status: 'archived' })).toBeNull();
  });

  it('findMany filters by equality', async () => {
    await seed();
    expect((await repo.findMany({ status: 'open' })).map((t) => t.id)).toEqual(['t1', 't3']);
    expect(await repo.findMany()).toHaveLength(3);
  });

  it('findMany applies limit', async () => {
    await seed();
    expect(await repo.findMany(undefined, { limit: 2 })).toHaveLength(2);
  });

  it('update changes the row', async () => {
    await seed();
    const updated = await repo.update('t1', { status: 'done' });
    expect(updated).toMatchObject({ id: 't1', status: 'done' });
    expect(await repo.findById('t1')).toMatchObject({ status: 'done' });
  });

  it('update on a missing id signals not-found', async () => {
    await expect(repo.update('missing', { status: 'done' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.update('missing', { status: 'done' })).rejects.toThrow('todo "missing" not found');
    expect(log.getAll().at(-1)?.affected_rows).toBe(0);
  });

  it('delete removes the row', async () => {
    await seed();
    await repo.delete('t1');
    expect(await repo.findById('t1')).toBeNull();
  });

  it('delete on a missing id signals not-found', async () => {
    await expect(repo.delete('missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(log.getAll().at(-1)?.affected_rows).toBe(0);
  });

  it('logs each operation with the capability, entity and only same-entity invariants', async () => {
    await repo.create({ id: 't1', title: 'a', status: 'open' });
    await repo.findById('t1');
    await repo.delete('t1');
    expect(log.getAll().map((e) => [e.capability, e.entity, e.operation, e.invariants_checked])).toEqual([
      ['manage_todos', 'todo', 'insert', ['todo_title_not_empty']],
      ['manage_todos', 'todo', 'select', ['todo_title_not_empty']],
      ['manage_todos', 'todo', 'delete', ['todo_title_not_empty']],
    ]);
  });

  it('logs the SQL template and affected row count', async () => {
    await repo.findById('missing');
    const entry = log.getAll()[0];
    expect(entry?.sql_template).toBe('SELECT "id", "title", "status" FROM "todo" WHERE "id" = $1 LIMIT 1');
    expect(entry?.affected_rows).toBe(0);
  });

  it('exposes the entity spec', () => {
    expect(repo.getEntitySpec().name).toBe('todo');
  });
});

describe('SysmaraRepository pagination and ordering', () => {
  async function pages(driver: DatabaseDriver): Promise<{ page1: string[]; page2: string[]; ordered: string[] }> {
    const specs = makeSpecs();
    await driver.connect();
    await driver.exec(generateSchema(specs, 'sqlite'));
    const repo = new SysmaraRepository<Todo>('todo', makeCapability(), specs, new OperationLog(), driver);
    for (const [id, title] of [['t1', 'c'], ['t2', 'a'], ['t3', 'd'], ['t4', 'b']] as const) {
      await repo.create({ id, title, status: 'open' });
    }
    const page1 = (await repo.findMany(undefined, { limit: 2, offset: 0 })).map((t) => t.id);
    const page2 = (await repo.findMany(undefined, { limit: 2, offset: 2 })).map((t) => t.id);
    const ordered = (await repo.findMany(undefined, { orderBy: 'title', orderDir: 'asc' })).map((t) => t.title);
    await driver.disconnect();
    return { page1, page2, ordered };
  }

  it('sqlite returns distinct pages and honours ORDER BY', async () => {
    expect(await pages(new SqliteDriver(':memory:'))).toEqual({
      page1: ['t1', 't2'],
      page2: ['t3', 't4'],
      ordered: ['a', 'b', 'c', 'd'],
    });
  });

  it('in-memory matches sqlite for pagination and ordering', async () => {
    expect(await pages(new InMemoryDriver())).toEqual(await pages(new SqliteDriver(':memory:')));
  });
});

describe('SysmaraRepository construction', () => {
  it('throws when the entity is not in the specs', () => {
    expect(() => new SysmaraRepository('ghost', makeCapability(), makeSpecs(), new OperationLog(), new InMemoryDriver()))
      .toThrow('Entity "ghost" not found in system specs.');
  });

  it('rejects access to an entity the capability does not declare', async () => {
    const repo = new SysmaraRepository<Todo>('todo', makeCapability({ entities: [] }), makeSpecs(), new OperationLog(), new InMemoryDriver());
    await expect(repo.findById('t1')).rejects.toThrow(/does not declare access to entity "todo"/);
  });
});

describe('operation-log invariants', () => {
  const inv = (name: string, entity: string) => ({
    name,
    description: 'x',
    entity,
    rule: 'x',
    severity: 'error' as const,
    enforcement: 'runtime' as const,
  });

  it('keeps capability order, drops unknown and other-entity names, and lets the first spec decide', () => {
    const specs = makeSpecs({
      invariants: [inv('b', 'todo'), inv('a', 'todo'), inv('dup', 'project'), inv('dup', 'todo'), inv('p', 'project')],
    });
    const cap = makeCapability({ invariants: ['a', 'missing', 'p', 'b', 'dup', 'a'] });
    expect(resolveInvariantsChecked(specs, cap, 'todo')).toEqual(['a', 'b', 'a']);
  });

  it('gives every log entry its own invariants array', async () => {
    const driver = new InMemoryDriver('sqlite');
    await driver.connect();
    const specs = makeSpecs();
    await driver.exec(generateSchema(specs, 'sqlite'));
    const log = new OperationLog();
    const repo = new SysmaraRepository<Todo>('todo', makeCapability(), specs, log, driver);
    await repo.findById('x');
    await repo.findById('y');
    const [first, second] = log.getAll();
    first?.invariants_checked.push('mutated');
    expect(second?.invariants_checked).toEqual(['todo_title_not_empty']);
    await repo.findById('z');
    expect(log.getAll().at(-1)?.invariants_checked).toEqual(['todo_title_not_empty']);
    await driver.disconnect();
  });

  it('logs the same invariants through SysmaraORM.repository() as a directly built repository', async () => {
    const specs = makeSpecs();
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
    await orm.connect();
    await orm.applySchema();
    await orm.repository<Todo>('todo', 'manage_todos').findById('x');
    await orm.repository<Todo>('todo', 'manage_todos').findById('y');
    expect(orm.getOperationLog().map((e) => e.invariants_checked)).toEqual([
      ['todo_title_not_empty'],
      ['todo_title_not_empty'],
    ]);
    await orm.disconnect();
  });
});

describe('SysmaraRepository.create id generation is consistent across providers', () => {
  /** A driver that records the INSERT and answers RETURNING with nothing (worst case). */
  function recordingDriver(provider: 'postgresql' | 'mysql' | 'sqlite'): DatabaseDriver & { inserts: unknown[][] } {
    const inserts: unknown[][] = [];
    return {
      provider,
      inserts,
      connect: async () => {},
      disconnect: async () => {},
      exec: async () => {},
      isConnected: () => true,
      query: async (_sql: string, params?: unknown[]) => {
        inserts.push(params ?? []);
        return { rows: [], rowCount: 1 };
      },
    } as unknown as DatabaseDriver & { inserts: unknown[][] };
  }

  it.each(['postgresql', 'mysql', 'sqlite'] as const)('%s: an absent string id is generated client-side', async (provider) => {
    const driver = recordingDriver(provider);
    const repo = new SysmaraRepository<Todo>('todo', makeCapability(), makeSpecs(), new OperationLog(), driver);
    const created = await repo.create({ title: 't', status: 'open' });
    expect(typeof created.id).toBe('string');
    expect(driver.inserts[0]).toContain(created.id);
  });

  it('uuid-typed ids are generated too; numeric ids are left to the database', async () => {
    const withType = (type: string): SystemSpecs => makeSpecs({
      entities: [{ name: 'todo', description: 'x', module: 'tasks', fields: [
        { name: 'id', type, required: true },
        { name: 'title', type: 'string', required: true },
      ] }],
    });
    const uuidDriver = recordingDriver('postgresql');
    const uuidRepo = new SysmaraRepository<Record<string, unknown>>('todo', makeCapability(), withType('uuid'), new OperationLog(), uuidDriver);
    expect(typeof (await uuidRepo.create({ title: 't' })).id).toBe('string');

    const intDriver = recordingDriver('postgresql');
    const intRepo = new SysmaraRepository<Record<string, unknown>>('todo', makeCapability(), withType('integer'), new OperationLog(), intDriver);
    expect((await intRepo.create({ title: 't' })).id).toBeUndefined();
    expect(intDriver.inserts[0]).toEqual(['t']);
  });
});
