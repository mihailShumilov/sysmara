import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SysmaraRepository } from '../../../../src/database/adapters/sysmara-orm/repository.js';
import { OperationLog } from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import { InMemoryDriver, SqliteDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import type { DatabaseDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import { generateSchema } from '../../../../src/database/adapters/sysmara-orm/schema-generator.js';
import type { CapabilitySpec, SystemSpecs } from '../../../../src/types/index.js';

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

  it('update on a missing id resolves with a fabricated row', async () => {
    expect(await repo.update('missing', { status: 'done' })).toEqual({ id: 'missing', status: 'done' });
  });

  // BUG: repository.ts update() (~line 156) falls back to `{ id, ...data }` when no row
  // was updated, so callers (and `PUT /todos/:id`) report success for a missing record.
  it.fails('update on a missing id signals not-found', async () => {
    await expect(repo.update('missing', { status: 'done' })).rejects.toThrow();
  });

  it('delete removes the row', async () => {
    await seed();
    await repo.delete('t1');
    expect(await repo.findById('t1')).toBeNull();
  });

  it('delete on a missing id resolves without error', async () => {
    await expect(repo.delete('missing')).resolves.toBeUndefined();
  });

  // BUG: repository.ts delete() (~line 171) ignores the driver's rowCount, so
  // `DELETE /todos/:id` answers { success: true } for an id that never existed.
  it.fails('delete on a missing id signals not-found', async () => {
    await expect(repo.delete('missing')).rejects.toThrow();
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

  it('in-memory returns page 1 again for page 2 and ignores ORDER BY', async () => {
    expect(await pages(new InMemoryDriver())).toEqual({
      page1: ['t1', 't2'],
      page2: ['t1', 't2'],
      ordered: ['c', 'a', 'd', 'b'],
    });
  });

  // BUG: see InMemoryDriver.handleSelect (driver.ts ~line 470): OFFSET and ORDER BY are
  // ignored, so `sysmara start` without a database paginates incorrectly.
  it.fails('in-memory matches sqlite for pagination and ordering', async () => {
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
