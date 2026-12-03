import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SysmaraORM } from '../../../../src/database/adapters/sysmara-orm/orm.js';
import { InMemoryDriver, SqliteDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import { CapabilityQueryBuilder } from '../../../../src/database/adapters/sysmara-orm/query-builder.js';
import { MigrationEngine } from '../../../../src/database/adapters/sysmara-orm/migration-engine.js';
import { OperationLog } from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import type { CapabilitySpec, SystemSpecs } from '../../../../src/types/index.js';

function makeCapability(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: 'x',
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
        description: 'x',
        module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
        ],
      },
    ],
    capabilities: [
      makeCapability('create_todo', { input: [{ name: 'title', type: 'string', required: true }] }),
      makeCapability('get_todo'),
      makeCapability('update_todo'),
      makeCapability('delete_todo'),
      makeCapability('ping', { entities: [] }),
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

describe('SysmaraORM connection lifecycle', () => {
  it('is not connected before connect()', () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    expect(orm.isConnected()).toBe(false);
    expect(() => orm.getDriver()).toThrow('ORM not connected. Call orm.connect() first.');
  });

  it('uses the in-memory driver when no connection string is configured', async () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'mysql' }, makeSpecs());
    await orm.connect();
    expect(orm.getDriver()).toBeInstanceOf(InMemoryDriver);
    expect(orm.getDriver().provider).toBe('mysql');
    await orm.disconnect();
    expect(orm.isConnected()).toBe(false);
  });

  it('uses a real driver when a connection string is configured', async () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' }, makeSpecs());
    await orm.connect();
    expect(orm.getDriver()).toBeInstanceOf(SqliteDriver);
    await orm.disconnect();
  });

  it('connect() is a no-op when already connected', async () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    await orm.connect();
    const first = orm.getDriver();
    await orm.connect();
    expect(orm.getDriver()).toBe(first);
  });

  it('disconnect() without a driver is a no-op', async () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    await expect(orm.disconnect()).resolves.toBeUndefined();
  });

  it('applySchema() requires a connection', async () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    await expect(orm.applySchema()).rejects.toThrow('ORM not connected');
  });

  it('repository() requires a connection', () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    expect(() => orm.repository('todo')).toThrow(/ORM not connected/);
  });
});

describe('SysmaraORM accessors', () => {
  const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs(), { operationLogMaxEntries: 5 });

  it('exposes the query builder, migration engine and operation log', () => {
    expect(orm.getQueryBuilder()).toBeInstanceOf(CapabilityQueryBuilder);
    expect(orm.getMigrationEngine()).toBeInstanceOf(MigrationEngine);
    expect(orm.getOperationLogInstance()).toBeInstanceOf(OperationLog);
    expect(orm.getOperationLogCapacity()).toBe(5);
  });

  it('generateSchema() targets the configured provider', () => {
    expect(orm.generateSchema()).toContain('-- Provider: sqlite');
  });

  it('planMigration() diffs previous specs against the current ones', () => {
    const plan = orm.planMigration(makeSpecs({ entities: [] }));
    expect(plan.steps.map((s) => [s.action, s.entity])).toEqual([['create_table', 'todo']]);
  });
});

describe('SysmaraORM.repository and capability()', () => {
  let orm: SysmaraORM;

  beforeEach(async () => {
    orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' }, makeSpecs());
    await orm.connect();
    await orm.applySchema();
  });

  afterEach(async () => {
    await orm.disconnect();
  });

  it('repository() without a capability uses the first capability declaring the entity', async () => {
    await orm.repository('todo').findById('x');
    expect(orm.getOperationLog()[0]?.capability).toBe('create_todo');
  });

  it('repository() throws when no capability declares the entity', () => {
    expect(() => orm.repository('ghost')).toThrow('No capability found that declares access to entity "ghost"');
  });

  it('repository() throws for an unknown capability and lists the available ones', () => {
    expect(() => orm.repository('todo', 'nope')).toThrow(
      'Capability "nope" not found in system specs. Available capabilities: [create_todo, get_todo, update_todo, delete_todo, ping]',
    );
  });

  it('capability() validates required input fields', async () => {
    await expect(orm.capability('create_todo', {})).rejects.toThrow(
      'Capability "create_todo" requires input field "title" but it was not provided.',
    );
  });

  it('capability() runs create → get → update → delete end to end', async () => {
    const created = await orm.capability('create_todo', { id: 't1', title: 'a' });
    expect(created).toMatchObject({ id: 't1', title: 'a' });
    expect(await orm.capability('get_todo', { id: 't1' })).toMatchObject({ title: 'a' });
    expect(await orm.capability('update_todo', { id: 't1', title: 'b' })).toMatchObject({ title: 'b' });
    expect(await orm.capability('delete_todo', { id: 't1' })).toEqual({ success: true, deleted: 't1' });
    expect(await orm.capability('get_todo', { id: 't1' })).toBeNull();
  });

  it('capability() without an id lists with the input as filters', async () => {
    await orm.capability('create_todo', { id: 't1', title: 'a' });
    await orm.capability('create_todo', { id: 't2', title: 'b' });
    expect(await orm.capability('get_todo', { title: 'b' })).toEqual([{ id: 't2', title: 'b' }]);
  });

  it('capability() logs a summary entry after the repository entry', async () => {
    await orm.capability('create_todo', { id: 't1', title: 'a' });
    const log = orm.getOperationLog();
    expect(log.map((e) => [e.operation, e.sql_template.startsWith('--')])).toEqual([
      ['insert', false],
      ['insert', true],
    ]);
    expect(log[1]?.sql_template).toBe('-- capability: create_todo → entity: todo');
    expect(log[1]?.affected_fields).toEqual(['title']);
  });
});

describe('SysmaraORM.capability() agrees with the capability handlers', () => {
  let orm: SysmaraORM;
  const specs = makeSpecs({
    entities: [
      {
        name: 'todo', description: 'x', module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'status', type: 'string', required: false },
        ],
      },
      {
        name: 'todo_tag', description: 'x', module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'todo_id', type: 'string', required: false },
          { name: 'tag', type: 'string', required: false },
        ],
      },
    ],
    capabilities: [
      makeCapability('create_todo'),
      makeCapability('get_todo'),
      makeCapability('publish_todo'),
      makeCapability('tag_todo', { entities: ['todo', 'todo_tag'] }),
      makeCapability('untag_todo', { entities: ['todo', 'todo_tag'] }),
    ],
  });

  beforeEach(async () => {
    orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' }, specs);
    await orm.connect();
    await orm.applySchema();
    await orm.capability('create_todo', { id: 't1', title: 'Original', status: 'draft' });
  });

  afterEach(async () => {
    await orm.disconnect();
  });

  it('a transition sets only its field and ignores other input fields', async () => {
    const result = await orm.capability('publish_todo', { id: 't1', title: 'Sneaky', status: 'draft' });
    expect(result).toMatchObject({ id: 't1', title: 'Original', status: 'published' });
    expect(await orm.capability('get_todo', { id: 't1' })).toMatchObject({ title: 'Original', status: 'published' });
  });

  it('dissociate returns { success: true, deleted: <id> }', async () => {
    await orm.capability('tag_todo', { id: 'tt1', todo_id: 't1', tag: 'urgent' });
    expect(await orm.capability('untag_todo', { id: 'tt1' })).toEqual({ success: true, deleted: 'tt1' });
  });
});
