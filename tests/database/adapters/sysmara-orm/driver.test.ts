import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InMemoryDriver,
  SqliteDriver,
  PostgresDriver,
  MysqlDriver,
  createDriver,
  createInMemoryDriver,
  toMysqlStatements,
  resolveSqliteConnection,
} from '../../../../src/database/adapters/sysmara-orm/driver.js';
import { generateSchema } from '../../../../src/database/adapters/sysmara-orm/schema-generator.js';
import { CapabilityQueryBuilder } from '../../../../src/database/adapters/sysmara-orm/query-builder.js';
import { SysmaraRepository } from '../../../../src/database/adapters/sysmara-orm/repository.js';
import { OperationLog } from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import type { DatabaseProvider, SystemSpecs } from '../../../../src/types/index.js';

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      { name: 'user', description: 'x', module: 'm', fields: [{ name: 'id', type: 'string', required: true }, { name: 'email', type: 'string', required: true }] },
      { name: 'post', description: 'x', module: 'm', fields: [{ name: 'id', type: 'string', required: true }, { name: 'user_id', type: 'string', required: true }] },
    ],
    capabilities: [],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

/** A fake pg/mysql pool that records every query. */
function makeFakePool(result: unknown) {
  const calls: Array<{ sql: string; params: unknown[] | undefined }> = [];
  let ended = false;
  return {
    calls,
    isEnded: () => ended,
    pool: {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return result;
      },
      end: async () => {
        ended = true;
      },
    },
  };
}

/** A fake mysql2 pool that answers each query with the next queued result. */
function makeSequencedPool(results: unknown[]) {
  const calls: Array<{ sql: string; params: unknown[] | undefined }> = [];
  let next = 0;
  return {
    calls,
    pool: {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        const result = results[next++];
        if (result === undefined) throw new Error(`unexpected query: ${sql}`);
        return result;
      },
      end: async () => {},
    },
  };
}

/** Injects a fake connection pool into a driver's private `pool` field. */
function withPool<T extends object>(driver: T, pool: unknown): T {
  Object.assign(driver, { pool });
  return driver;
}

describe('createDriver', () => {
  it.each<[DatabaseProvider, unknown]>([
    ['postgresql', PostgresDriver],
    ['mysql', MysqlDriver],
    ['sqlite', SqliteDriver],
  ])('creates the %s driver', (provider, ctor) => {
    const driver = createDriver(provider, 'conn');
    expect(driver).toBeInstanceOf(ctor);
    expect(driver.provider).toBe(provider);
    expect(driver.isConnected()).toBe(false);
  });

  it('throws for an unsupported provider', () => {
    expect(() => createDriver('oracle' as DatabaseProvider, 'conn')).toThrow('Unsupported database provider: oracle');
  });

  it('createInMemoryDriver emulates the requested provider (sqlite by default)', () => {
    expect(createInMemoryDriver().provider).toBe('sqlite');
    expect(createInMemoryDriver('mysql')).toBeInstanceOf(InMemoryDriver);
    expect(createInMemoryDriver('mysql').provider).toBe('mysql');
  });
});

describe('InMemoryDriver', () => {
  let driver: InMemoryDriver;

  beforeEach(async () => {
    driver = new InMemoryDriver();
    await driver.connect();
    await driver.exec('CREATE TABLE IF NOT EXISTS "todo" ("id" TEXT);');
  });

  async function seed(...titles: string[]): Promise<void> {
    for (const [i, title] of titles.entries()) {
      await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3) RETURNING *', [`t${i + 1}`, title, i + 1]);
    }
  }

  it('tracks the connection state', async () => {
    expect(driver.isConnected()).toBe(true);
    await driver.disconnect();
    expect(driver.isConnected()).toBe(false);
  });

  it('clears all data on disconnect', async () => {
    await seed('a');
    await driver.disconnect();
    await driver.connect();
    expect((await driver.query('SELECT * FROM "todo"')).rows).toEqual([]);
  });

  it('returns an empty result for SQL without a table name', async () => {
    expect(await driver.query('SELECT 1')).toEqual({ rows: [], rowCount: 0 });
  });

  it('inserts a row and fills in timestamps', async () => {
    const { rows, rowCount } = await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2) RETURNING *', ['t1', 'Write tests']);
    expect(rowCount).toBe(1);
    expect(rows[0]).toMatchObject({ id: 't1', title: 'Write tests' });
    expect(typeof rows[0]?.created_at).toBe('string');
    expect(typeof rows[0]?.updated_at).toBe('string');
  });

  it('generates an id when none is given', async () => {
    const { rows } = await driver.query('INSERT INTO "todo" ("title") VALUES ($1)', ['x']);
    expect(String(rows[0]?.id)).toMatch(/^mem_1_\d+$/);
  });

  it('filters SELECT by every AND-ed equality condition', async () => {
    await seed('a', 'b', 'a');
    const { rows } = await driver.query('SELECT * FROM "todo" WHERE "title" = $1 AND "rank" = $2', ['a', 3]);
    expect(rows.map((r) => r.id)).toEqual(['t3']);
  });

  it('applies a parameterized LIMIT', async () => {
    await seed('a', 'b', 'c');
    const { rows } = await driver.query('SELECT * FROM "todo" LIMIT $1', [2]);
    expect(rows.map((r) => r.id)).toEqual(['t1', 't2']);
  });

  it('applies a literal LIMIT', async () => {
    await seed('a', 'b', 'c');
    expect((await driver.query('SELECT * FROM "todo" LIMIT 1')).rows).toHaveLength(1);
  });

  it('sorts rows ascending by the ORDER BY column', async () => {
    await seed('b', 'c', 'a');
    const { rows } = await driver.query('SELECT * FROM "todo" ORDER BY "title" ASC');
    expect(rows.map((r) => r.title)).toEqual(['a', 'b', 'c']);
  });

  it('sorts rows by the ORDER BY column', async () => {
    await seed('b', 'c', 'a');
    const { rows } = await driver.query('SELECT * FROM "todo" ORDER BY "title" DESC');
    expect(rows.map((r) => r.title)).toEqual(['c', 'b', 'a']);
  });

  it('sorts numbers numerically and puts NULLs first like SQLite', async () => {
    await driver.query('INSERT INTO "todo" ("id", "rank") VALUES ($1, $2)', ['a', 10]);
    await driver.query('INSERT INTO "todo" ("id", "rank") VALUES ($1, $2)', ['b', 9]);
    await driver.query('INSERT INTO "todo" ("id", "rank") VALUES ($1, $2)', ['c', null]);
    const { rows } = await driver.query('SELECT * FROM "todo" ORDER BY "rank"');
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('returns the second page when OFFSET is given', async () => {
    await seed('a', 'b', 'c', 'd');
    const { rows } = await driver.query('SELECT * FROM "todo" LIMIT $1 OFFSET $2', [2, 2]);
    expect(rows.map((r) => r.id)).toEqual(['t3', 't4']);
  });

  it('combines WHERE, ORDER BY, LIMIT and OFFSET', async () => {
    await seed('x', 'y', 'x', 'x');
    const { rows } = await driver.query(
      'SELECT "id" FROM "todo" WHERE "title" = $1 ORDER BY "rank" DESC LIMIT $2 OFFSET $3',
      ['x', 1, 1],
    );
    expect(rows.map((r) => r.id)).toEqual(['t3']);
  });

  it('throws for an INSERT without a column list instead of inserting nothing', async () => {
    await expect(driver.query('INSERT INTO "todo" VALUES ($1, $2)', ['t1', 'x']))
      .rejects.toThrow('InMemoryDriver cannot interpret SQL: INSERT INTO "todo" VALUES ($1, $2)');
    expect((await driver.query('SELECT * FROM "todo"')).rows).toEqual([]);
  });

  it('throws for a WHERE condition it cannot interpret', async () => {
    await seed('a');
    await expect(driver.query('SELECT * FROM "todo" WHERE "rank" > $1', [0]))
      .rejects.toThrow('InMemoryDriver cannot interpret WHERE condition: "rank" > $1');
  });

  it('throws for SELECT clauses it cannot interpret', async () => {
    await expect(driver.query('SELECT "title", COUNT(*) FROM "todo" GROUP BY "title"'))
      .rejects.toThrow(/^InMemoryDriver cannot interpret SQL: /);
  });

  it('throws for a negative LIMIT', async () => {
    await expect(driver.query('SELECT * FROM "todo" LIMIT $1', [-1]))
      .rejects.toThrow('InMemoryDriver: LIMIT must be a non-negative integer, got -1');
  });

  it('throws for statements other than SELECT/INSERT/UPDATE/DELETE', async () => {
    await expect(driver.query('REPLACE INTO "todo" ("id") VALUES ($1)', ['t1']))
      .rejects.toThrow(/^InMemoryDriver cannot interpret SQL: /);
  });

  it('updates the matching row and bumps updated_at', async () => {
    await seed('a', 'b');
    const { rows, rowCount } = await driver.query('UPDATE "todo" SET "title" = $1 WHERE "id" = $2 RETURNING *', ['z', 't2']);
    expect(rowCount).toBe(1);
    expect(rows[0]).toMatchObject({ id: 't2', title: 'z' });
    expect((await driver.query('SELECT * FROM "todo" WHERE "id" = $1', ['t1'])).rows[0]?.title).toBe('a');
  });

  it('reports zero rows when updating a missing id', async () => {
    expect(await driver.query('UPDATE "todo" SET "title" = $1 WHERE "id" = $2', ['z', 'nope'])).toEqual({ rows: [], rowCount: 0 });
  });

  it('deletes the matching row and reports the count', async () => {
    await seed('a', 'b');
    expect((await driver.query('DELETE FROM "todo" WHERE "id" = $1', ['t1'])).rowCount).toBe(1);
    expect((await driver.query('DELETE FROM "todo" WHERE "id" = $1', ['t1'])).rowCount).toBe(0);
    expect((await driver.query('SELECT * FROM "todo"')).rows.map((r) => r.id)).toEqual(['t2']);
  });

  it('deletes every row for DELETE without a WHERE clause', async () => {
    await seed('a', 'b');
    expect((await driver.query('DELETE FROM "todo"')).rowCount).toBe(2);
    expect((await driver.query('SELECT * FROM "todo"')).rows).toEqual([]);
  });

  it('deletes only rows matching every AND-ed condition', async () => {
    await seed('a', 'b', 'a');
    expect((await driver.query('DELETE FROM "todo" WHERE "title" = $1 AND "rank" = $2', ['a', 3])).rowCount).toBe(1);
    expect((await driver.query('SELECT "id" FROM "todo"')).rows.map((r) => r.id)).toEqual(['t1', 't2']);
  });

  it('updates every row for UPDATE without a WHERE clause', async () => {
    await seed('a', 'b');
    const { rows, rowCount } = await driver.query('UPDATE "todo" SET "title" = $1 RETURNING *', ['z']);
    expect(rowCount).toBe(2);
    expect(rows.map((r) => r.title)).toEqual(['z', 'z']);
    expect((await driver.query('SELECT "title" FROM "todo"')).rows).toEqual([{ title: 'z' }, { title: 'z' }]);
  });

  it('updates only rows matching every AND-ed condition', async () => {
    await seed('a', 'b', 'a');
    const { rowCount } = await driver.query('UPDATE "todo" SET "title" = $1 WHERE "title" = $2 AND "rank" = $3', ['z', 'a', 3]);
    expect(rowCount).toBe(1);
    expect((await driver.query('SELECT "title" FROM "todo" ORDER BY "rank"')).rows.map((r) => r.title)).toEqual(['a', 'b', 'z']);
  });

  it('throws for an UPDATE WHERE condition it cannot interpret', async () => {
    await seed('a');
    await expect(driver.query('UPDATE "todo" SET "title" = $1 WHERE "rank" > $2', ['z', 0]))
      .rejects.toThrow('InMemoryDriver cannot interpret WHERE condition: "rank" > $2');
  });

  it('throws for an UPDATE SET clause it cannot interpret', async () => {
    await seed('a');
    await expect(driver.query('UPDATE "todo" SET "rank" = "rank" + 1 WHERE "id" = $1', ['t1']))
      .rejects.toThrow('InMemoryDriver cannot interpret SET clause: "rank" = "rank" + 1');
  });

  it('throws for a DELETE WHERE condition it cannot interpret', async () => {
    await expect(driver.query('DELETE FROM "todo" WHERE "rank" < $1', [5]))
      .rejects.toThrow('InMemoryDriver cannot interpret WHERE condition: "rank" < $1');
  });

  it('projects SELECT to the listed columns only', async () => {
    await seed('a');
    const { rows } = await driver.query('SELECT "id", "title" FROM "todo"');
    expect(rows).toEqual([{ id: 't1', title: 'a' }]);
  });

  it('returns NULL for selected columns a row does not have', async () => {
    await driver.query('INSERT INTO "todo" ("id") VALUES ($1)', ['t1']);
    expect((await driver.query('SELECT "id", "title" FROM "todo"')).rows).toEqual([{ id: 't1', title: null }]);
  });

  it('returns every column for SELECT *', async () => {
    await seed('a');
    const [row] = (await driver.query('SELECT * FROM "todo"')).rows;
    expect(Object.keys(row ?? {}).sort()).toEqual(['created_at', 'id', 'rank', 'title', 'updated_at']);
  });

  it('throws for a SELECT list that is not plain columns', async () => {
    await expect(driver.query('SELECT COUNT(*) FROM "todo"'))
      .rejects.toThrow('InMemoryDriver cannot interpret SELECT column: COUNT(*)');
  });

  it('returns copies so callers cannot mutate stored rows', async () => {
    await seed('a');
    const [row] = (await driver.query('SELECT * FROM "todo"')).rows;
    if (row) row.title = 'mutated';
    expect((await driver.query('SELECT "title" FROM "todo"')).rows).toEqual([{ title: 'a' }]);
  });
});

describe('InMemoryDriver foreign keys', () => {
  const insertUser = 'INSERT INTO "user" ("id", "email") VALUES ($1, $2) RETURNING *';
  const insertPost = 'INSERT INTO "post" ("id", "user_id") VALUES ($1, $2) RETURNING *';

  /** Runs `sql` and returns the thrown error's code, or 'ok'. */
  async function outcome(driver: { query(sql: string, params?: unknown[]): Promise<unknown> }, sql: string, params: unknown[]): Promise<string> {
    try {
      await driver.query(sql, params);
      return 'ok';
    } catch (err) {
      return String((err as { code?: unknown }).code);
    }
  }

  /** The same statements against the in-memory driver and real SQLite, which must agree. */
  const STEPS: Array<[string, string, unknown[], string]> = [
    ['insert a parent', insertUser, ['u1', 'a@x'], 'ok'],
    ['insert a child referencing it', insertPost, ['p1', 'u1'], 'ok'],
    ['insert a child referencing a missing parent', insertPost, ['p2', 'ghost'], 'SQLITE_CONSTRAINT_FOREIGNKEY'],
    ['repoint a child at a missing parent', 'UPDATE "post" SET "user_id" = $1 WHERE "id" = $2 RETURNING *', ['ghost', 'p1'], 'SQLITE_CONSTRAINT_FOREIGNKEY'],
    ['change a referenced parent id', 'UPDATE "user" SET "id" = $1 WHERE "id" = $2 RETURNING *', ['u9', 'u1'], 'SQLITE_CONSTRAINT_FOREIGNKEY'],
    ['delete a referenced parent', 'DELETE FROM "user" WHERE "id" = $1', ['u1'], 'SQLITE_CONSTRAINT_FOREIGNKEY'],
    ['delete the child', 'DELETE FROM "post" WHERE "id" = $1', ['p1'], 'ok'],
    ['delete the now unreferenced parent', 'DELETE FROM "user" WHERE "id" = $1', ['u1'], 'ok'],
  ];

  it('enforces the FOREIGN KEY constraints of the schema it was given, exactly like SQLite', async () => {
    const memory = new InMemoryDriver();
    const sqlite = new SqliteDriver(':memory:');
    for (const driver of [memory, sqlite]) {
      await driver.connect();
      await driver.exec(generateSchema(makeSpecs(), 'sqlite'));
    }
    for (const [label, sql, params, expected] of STEPS) {
      expect(await outcome(sqlite, sql, params), `sqlite: ${label}`).toBe(expected);
      expect(await outcome(memory, sql, params), `memory: ${label}`).toBe(expected);
    }
    // Rejected writes leave no trace
    expect((await memory.query('SELECT * FROM "post"')).rows).toEqual([]);
    expect((await memory.query('SELECT * FROM "user"')).rows).toEqual([]);
    await sqlite.disconnect();
  });

  it('allows NULL references and tables without a known schema', async () => {
    const driver = new InMemoryDriver();
    await driver.connect();
    await driver.exec(generateSchema(makeSpecs(), 'sqlite'));
    expect(await outcome(driver, insertPost, ['p1', null], )).toBe('ok');
    // A table that was never declared has no constraints
    expect(await outcome(driver, 'INSERT INTO "loose" ("id", "user_id") VALUES ($1, $2)', ['l1', 'ghost'])).toBe('ok');
  });

  it('allows deleting a self-referencing parent together with its children', async () => {
    const driver = new InMemoryDriver();
    await driver.connect();
    await driver.exec(`CREATE TABLE "node" ("id" TEXT PRIMARY KEY, "kind" TEXT, "parent_id" TEXT,
      CONSTRAINT fk_node_node FOREIGN KEY ("parent_id") REFERENCES "node" ("id"));`);
    await driver.query('INSERT INTO "node" ("id", "kind", "parent_id") VALUES ($1, $2, $3)', ['n1', 'tree', null]);
    await driver.query('INSERT INTO "node" ("id", "kind", "parent_id") VALUES ($1, $2, $3)', ['n2', 'tree', 'n1']);
    expect(await outcome(driver, 'DELETE FROM "node" WHERE "id" = $1', ['n1'])).toBe('SQLITE_CONSTRAINT_FOREIGNKEY');
    expect(await outcome(driver, 'DELETE FROM "node" WHERE "kind" = $1', ['tree'])).toBe('ok');
  });

  it.each([
    ['postgresql', '23503', '23503'],
    ['mysql', 'ER_NO_REFERENCED_ROW_2', 'ER_ROW_IS_REFERENCED_2'],
  ] as const)('reports %s error codes when emulating that provider', async (provider, insertCode, deleteCode) => {
    const driver = new InMemoryDriver(provider);
    await driver.connect();
    await driver.exec(generateSchema(makeSpecs(), provider));
    expect(await outcome(driver, insertPost, ['p1', 'ghost'])).toBe(insertCode);
    await driver.query(insertUser, ['u1', 'a@x']);
    await driver.query(insertPost, ['p1', 'u1']);
    expect(await outcome(driver, 'DELETE FROM "user" WHERE "id" = $1', ['u1'])).toBe(deleteCode);
  });
});

describe('SqliteDriver', () => {
  let driver: SqliteDriver;

  beforeEach(async () => {
    driver = new SqliteDriver('');
    await driver.connect();
    await driver.exec('CREATE TABLE "todo" ("id" TEXT PRIMARY KEY, "title" TEXT, "rank" INTEGER);');
  });

  afterEach(async () => {
    await driver.disconnect();
  });

  it('throws when used before connect()', async () => {
    const fresh = new SqliteDriver(':memory:');
    await expect(fresh.query('SELECT 1')).rejects.toThrow('SQLite driver not connected');
    await expect(fresh.exec('SELECT 1')).rejects.toThrow('SQLite driver not connected');
  });

  it('binds booleans as 1/0 (better-sqlite3 cannot bind booleans)', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)', ['t1', 'a', true]);
    await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)', ['t2', 'b', false]);
    const { rows } = await driver.query('SELECT "id", "rank" FROM "todo" WHERE "rank" = $1', [true]);
    expect(rows).toEqual([{ id: 't1', rank: 1 }]);
  });

  it('returns the inserted row for INSERT ... RETURNING *', async () => {
    const { rows, rowCount } = await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2) RETURNING *', ['t1', 'a']);
    expect(rowCount).toBe(1);
    expect(rows).toEqual([{ id: 't1', title: 'a', rank: null }]);
  });

  it('returns the updated row for UPDATE ... RETURNING *', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2)', ['t1', 'a']);
    const { rows } = await driver.query('UPDATE "todo" SET "title" = $1 WHERE "id" = $2 RETURNING *', ['b', 't1']);
    expect(rows).toEqual([{ id: 't1', title: 'b', rank: null }]);
  });

  it('returns rows for UPDATE ... RETURNING * with several WHERE parameters', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)', ['t1', 'a', 1]);
    await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)', ['t2', 'a', 2]);
    const result = await driver.query(
      'UPDATE "todo" SET "title" = $1 WHERE "title" = $2 AND "rank" = $3 RETURNING *',
      ['b', 'a', 2],
    );
    expect(result).toEqual({ rows: [{ id: 't2', title: 'b', rank: 2 }], rowCount: 1 });
  });

  it('returns the row when UPDATE ... RETURNING * changes the column it filters on', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2)', ['t1', 'a']);
    const { rows } = await driver.query('UPDATE "todo" SET "title" = $1 WHERE "title" = $2 RETURNING *', ['b', 'a']);
    expect(rows).toEqual([{ id: 't1', title: 'b', rank: null }]);
  });

  it('returns no rows for UPDATE ... RETURNING * that matches nothing', async () => {
    expect(await driver.query('UPDATE "todo" SET "title" = $1 WHERE "id" = $2 RETURNING *', ['b', 'nope']))
      .toEqual({ rows: [], rowCount: 0 });
  });

  it('returns rows for a WITH ... SELECT query', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2)', ['t1', 'a']);
    const { rows } = await driver.query('WITH x AS (SELECT "id" FROM "todo" WHERE "title" = $1) SELECT * FROM x', ['a']);
    expect(rows).toEqual([{ id: 't1' }]);
  });

  it('reuses a prepared statement across calls with different parameters', async () => {
    const insert = 'INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)';
    for (let i = 0; i < 20; i++) await driver.query(insert, [`t${i}`, `title${i}`, i]);
    const select = 'SELECT "title" FROM "todo" WHERE "id" = $1';
    for (let i = 0; i < 20; i++) {
      expect((await driver.query(select, [`t${i}`])).rows).toEqual([{ title: `title${i}` }]);
    }
  });

  it('keeps working when more distinct statements run than the cache holds', async () => {
    for (let i = 0; i < 600; i++) {
      expect((await driver.query(`SELECT ${i} AS "n" FROM "todo" WHERE "id" = $1`, ['x'])).rows).toEqual([]);
    }
    await driver.query('INSERT INTO "todo" ("id") VALUES ($1)', ['x']);
    expect((await driver.query('SELECT 0 AS "n" FROM "todo" WHERE "id" = $1', ['x'])).rows).toEqual([{ n: 0 }]);
    expect((await driver.query('SELECT 599 AS "n" FROM "todo" WHERE "id" = $1', ['x'])).rows).toEqual([{ n: 599 }]);
  });

  it('sees schema changes made through exec() after a statement was cached', async () => {
    await driver.query('INSERT INTO "todo" ("id") VALUES ($1)', ['t1']);
    const select = 'SELECT * FROM "todo" WHERE "id" = $1';
    expect((await driver.query(select, ['t1'])).rows).toEqual([{ id: 't1', title: null, rank: null }]);
    await driver.exec('ALTER TABLE "todo" ADD COLUMN "done" INTEGER DEFAULT 0;');
    expect((await driver.query(select, ['t1'])).rows).toEqual([{ id: 't1', title: null, rank: null, done: 0 }]);
  });

  it('does not reuse statements from a previous connection', async () => {
    const select = 'SELECT "id" FROM "todo" WHERE "id" = $1';
    await driver.query(select, ['t1']);
    await driver.disconnect();
    await driver.connect();
    await driver.exec('CREATE TABLE "todo" ("id" TEXT PRIMARY KEY);');
    await driver.query('INSERT INTO "todo" ("id") VALUES ($1)', ['t1']);
    expect((await driver.query(select, ['t1'])).rows).toEqual([{ id: 't1' }]);
  });

  it('maps $N placeholders to positional params even when out of order', async () => {
    await driver.query('INSERT INTO "todo" ("id", "title", "rank") VALUES ($1, $2, $3)', ['t1', 'a', 7]);
    const { rows } = await driver.query('SELECT "id" FROM "todo" WHERE "rank" = $2 AND "title" = $1', ['a', 7]);
    expect(rows).toEqual([{ id: 't1' }]);
  });

  it('supports ORDER BY and OFFSET', async () => {
    for (const [i, title] of ['b', 'd', 'a', 'c'].entries()) {
      await driver.query('INSERT INTO "todo" ("id", "title") VALUES ($1, $2)', [`t${i}`, title]);
    }
    const { rows } = await driver.query('SELECT "title" FROM "todo" ORDER BY "title" ASC LIMIT $1 OFFSET $2', [2, 2]);
    expect(rows.map((r) => r.title)).toEqual(['c', 'd']);
  });

  it('reports affected rows for DELETE', async () => {
    await driver.query('INSERT INTO "todo" ("id") VALUES ($1)', ['t1']);
    expect(await driver.query('DELETE FROM "todo" WHERE "id" = $1', ['t1'])).toEqual({ rows: [], rowCount: 1 });
  });

  it('drops CREATE EXTENSION lines so a postgres schema header does not break exec', async () => {
    await driver.exec('CREATE EXTENSION IF NOT EXISTS "pgcrypto";\nCREATE TABLE "x" ("id" TEXT);');
    expect((await driver.query(`SELECT name FROM sqlite_master WHERE name = 'x'`)).rows).toHaveLength(1);
  });

  it('applies the generated sqlite schema', async () => {
    await driver.exec(generateSchema(makeSpecs(), 'sqlite'));
    const { rows } = await driver.query(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`);
    expect(rows.map((r) => r.name)).toEqual(['post', 'todo', 'user']);
  });

  describe('connection strings', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'sysmara-sqlite-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

    it.each(['sqlite://', 'file:', ''])('opens a file database for prefix %j', async (prefix) => {
      const file = join(dir, 'data.db');
      const fileDriver = new SqliteDriver(`${prefix}${file}`);
      await fileDriver.connect();
      expect(fileDriver.isConnected()).toBe(true);
      await fileDriver.disconnect();
      expect(fileDriver.isConnected()).toBe(false);
      expect((await stat(file)).isFile()).toBe(true);
    });

    it.each(['sqlite://', 'file:', ''])('creates missing parent directories for prefix %j', async (prefix) => {
      const file = join(dir, 'data', 'nested', 'dev.db');
      const fileDriver = new SqliteDriver(`${prefix}${file}`);
      await fileDriver.connect();
      await fileDriver.disconnect();
      expect((await stat(file)).isFile()).toBe(true);
    });

    it('wraps open failures with a descriptive message', async () => {
      // The parent "directory" is a regular file, so it can be neither created nor opened.
      await writeFile(join(dir, 'blocker'), 'x');
      await expect(new SqliteDriver(join(dir, 'blocker', 'data.db')).connect())
        .rejects.toThrow(/^Failed to open SQLite database: /);
    });
  });
});

describe('PostgresDriver (fake pool)', () => {
  it('throws when used before connect()', async () => {
    const driver = new PostgresDriver('postgres://x');
    await expect(driver.query('SELECT 1')).rejects.toThrow('PostgreSQL driver not connected');
    await expect(driver.exec('SELECT 1')).rejects.toThrow('PostgreSQL driver not connected');
  });

  it('passes SQL and params through unchanged', async () => {
    const fake = makeFakePool({ rows: [{ id: 1 }], rowCount: 1 });
    const driver = withPool(new PostgresDriver('postgres://x'), fake.pool);
    expect(await driver.query('SELECT * FROM "t" WHERE "id" = $1', [1])).toEqual({ rows: [{ id: 1 }], rowCount: 1 });
    expect(fake.calls).toEqual([{ sql: 'SELECT * FROM "t" WHERE "id" = $1', params: [1] }]);
  });

  it('falls back to rows.length when rowCount is null', async () => {
    const fake = makeFakePool({ rows: [{}, {}], rowCount: null });
    const driver = withPool(new PostgresDriver('postgres://x'), fake.pool);
    expect((await driver.query('SELECT 1')).rowCount).toBe(2);
  });

  it('exec sends the whole script in one query', async () => {
    const fake = makeFakePool({ rows: [] });
    const driver = withPool(new PostgresDriver('postgres://x'), fake.pool);
    await driver.exec('CREATE TABLE a (); CREATE TABLE b ();');
    expect(fake.calls.map((c) => c.sql)).toEqual(['CREATE TABLE a (); CREATE TABLE b ();']);
  });

  it('disconnect ends the pool', async () => {
    const fake = makeFakePool({ rows: [] });
    const driver = withPool(new PostgresDriver('postgres://x'), fake.pool);
    await driver.disconnect();
    expect(fake.isEnded()).toBe(true);
    await expect(driver.query('SELECT 1')).rejects.toThrow('not connected');
  });
});

describe('MysqlDriver (fake pool)', () => {
  it('throws when used before connect()', async () => {
    const driver = new MysqlDriver('mysql://x');
    await expect(driver.query('SELECT 1')).rejects.toThrow('MySQL driver not connected');
    await expect(driver.exec('SELECT 1')).rejects.toThrow('MySQL driver not connected');
  });

  it('converts $N placeholders to ?, reorders params and backtick-quotes identifiers', async () => {
    const fake = makeFakePool([[{ id: 1 }], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('SELECT * FROM "t" WHERE "b" = $2 AND "a" = $1', ['A', 'B']);
    expect(result).toEqual({ rows: [{ id: 1 }], rowCount: 1 });
    expect(fake.calls).toEqual([{ sql: 'SELECT * FROM `t` WHERE `b` = ? AND `a` = ?', params: ['B', 'A'] }]);
  });

  it('sends booleans as 1/0', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.query('SELECT * FROM "t" WHERE "a" = $1 AND "b" = $2', [true, false]);
    expect(fake.calls[0]?.params).toEqual([1, 0]);
  });

  it('reports affectedRows as rowCount for non-array results (e.g. OkPacket)', async () => {
    const fake = makeFakePool([{ affectedRows: 1 }, []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    expect(await driver.query('DELETE FROM "t" WHERE "id" = $1', [1])).toEqual({ rows: [], rowCount: 1 });
  });

  it('reports zero rows when the result has no affectedRows', async () => {
    const fake = makeFakePool([{}, []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    expect(await driver.query('DELETE FROM "t" WHERE "id" = $1', [1])).toEqual({ rows: [], rowCount: 0 });
  });

  it('exec runs statements one at a time and skips CREATE EXTENSION', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.exec('CREATE EXTENSION x; CREATE TABLE "a" (id INT);\nCREATE TABLE "b" (id INT);');
    expect(fake.calls.map((c) => c.sql)).toEqual(['CREATE TABLE `a` (id INT)', 'CREATE TABLE `b` (id INT)']);
  });

  it('creates every table from the generated mysql schema', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.exec(generateSchema(makeSpecs(), 'mysql'));
    const created = fake.calls.map((c) => /CREATE TABLE IF NOT EXISTS `(\w+)`/.exec(c.sql)?.[1]).filter(Boolean);
    expect(created).toEqual(['user', 'post']);
  });

  it('exec strips comment lines but keeps the statement that follows them', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.exec('-- header\n-- more\nCREATE TABLE "a" (id INT); /* note */ CREATE TABLE "b" (id INT) -- trailing\n;');
    expect(fake.calls.map((c) => c.sql)).toEqual(['CREATE TABLE `a` (id INT)', 'CREATE TABLE `b` (id INT)']);
  });

  it('exec leaves double quotes, semicolons and dashes inside string literals alone', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.exec(`INSERT INTO "t" ("v") VALUES ('say "hi"; -- ok', 'it''s', 'a\\'b');`);
    expect(fake.calls.map((c) => c.sql)).toEqual([`INSERT INTO \`t\` (\`v\`) VALUES ('say "hi"; -- ok', 'it''s', 'a\\'b')`]);
  });

  it('query does not rewrite double quotes inside string literals', async () => {
    const fake = makeFakePool([[], []]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.query(`SELECT * FROM "t" WHERE "note" = '"quoted"' AND "id" = $1`, [1]);
    expect(fake.calls).toEqual([{ sql: "SELECT * FROM `t` WHERE `note` = '\"quoted\"' AND `id` = ?", params: [1] }]);
  });
});

describe('MysqlDriver RETURNING emulation (fake pool)', () => {
  it('INSERT ... RETURNING * runs the insert without RETURNING, then selects the row by the provided id', async () => {
    const row = { id: 'u1', email: 'a@b.c' };
    const fake = makeSequencedPool([[{ affectedRows: 1, insertId: 0 }, []], [[row], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('INSERT INTO "user" ("email", "id") VALUES ($1, $2) RETURNING *', ['a@b.c', 'u1']);
    expect(result).toEqual({ rows: [row], rowCount: 1 });
    expect(fake.calls).toEqual([
      { sql: 'INSERT INTO `user` (`email`, `id`) VALUES (?, ?)', params: ['a@b.c', 'u1'] },
      { sql: 'SELECT * FROM `user` WHERE `id` = ?', params: ['u1'] },
    ]);
    expect(fake.calls.some((c) => /RETURNING/i.test(c.sql))).toBe(false);
  });

  it('INSERT ... RETURNING * without an id column selects by insertId', async () => {
    const row = { id: 42, email: 'a@b.c' };
    const fake = makeSequencedPool([[{ affectedRows: 1, insertId: 42 }, []], [[row], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('INSERT INTO "user" ("email") VALUES ($1) RETURNING *', ['a@b.c']);
    expect(result).toEqual({ rows: [row], rowCount: 1 });
    expect(fake.calls[1]).toEqual({ sql: 'SELECT * FROM `user` WHERE `id` = ?', params: [42] });
  });

  it('repository.create without an id generates one, so MySQL re-reads and returns the stored row', async () => {
    const fake = makeSequencedPool([
      [{ affectedRows: 1, insertId: 0 }, []],
      // The SELECT answers with whatever id the INSERT carried, plus a DB-filled column.
      [[{ id: 'from-db', email: 'a@b.c', created: 'now' }], []],
    ]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const specs = makeSpecs();
    const cap = { name: 'create_user', description: 'x', module: 'm', entities: ['user'], input: [], output: [], policies: [], invariants: [] };
    const repo = new SysmaraRepository<Record<string, unknown>>('user', cap, specs, new OperationLog(), driver);
    const created = await repo.create({ email: 'a@b.c' });
    const insert = fake.calls[0];
    const select = fake.calls[1];
    expect(insert?.sql).toBe('INSERT INTO `user` (`email`, `id`) VALUES (?, ?)');
    const generatedId = insert?.params?.[1];
    expect(generatedId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(select).toEqual({ sql: 'SELECT * FROM `user` WHERE `id` = ?', params: [generatedId] });
    expect(created).toEqual({ id: 'from-db', email: 'a@b.c', created: 'now' });
  });

  // Driver-level fallback only: SysmaraRepository.create always sends an id for string/uuid ids.
  it('INSERT ... RETURNING * with neither id nor insertId returns no rows but reports affected rows', async () => {
    const fake = makeSequencedPool([[{ affectedRows: 1, insertId: 0 }, []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('INSERT INTO "user" ("email") VALUES ($1) RETURNING *', ['a@b.c']);
    expect(result).toEqual({ rows: [], rowCount: 1 });
    expect(fake.calls).toHaveLength(1);
  });

  it('UPDATE ... RETURNING * runs the update, then selects with the same WHERE and its params', async () => {
    const row = { id: 'u1', email: 'new@b.c' };
    const fake = makeSequencedPool([[{ affectedRows: 1 }, []], [[row], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('UPDATE "user" SET "email" = $1 WHERE "id" = $2 RETURNING *', ['new@b.c', 'u1']);
    expect(result).toEqual({ rows: [row], rowCount: 1 });
    expect(fake.calls).toEqual([
      { sql: 'UPDATE `user` SET `email` = ? WHERE `id` = ?', params: ['new@b.c', 'u1'] },
      { sql: 'SELECT * FROM `user` WHERE `id` = ?', params: ['u1'] },
    ]);
  });

  it('UPDATE ... RETURNING * returns the row even when MySQL reports 0 changed rows (values unchanged)', async () => {
    const row = { id: 'u1', email: 'same@b.c' };
    const fake = makeSequencedPool([[{ affectedRows: 0 }, []], [[row], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('UPDATE "user" SET "email" = $1 WHERE "id" = $2 RETURNING *', ['same@b.c', 'u1']);
    expect(result).toEqual({ rows: [row], rowCount: 1 });
  });

  it('UPDATE ... RETURNING * on a missing id returns no rows', async () => {
    const fake = makeSequencedPool([[{ affectedRows: 0 }, []], [[], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const result = await driver.query('UPDATE "user" SET "email" = $1 WHERE "id" = $2 RETURNING *', ['x', 'missing']);
    expect(result).toEqual({ rows: [], rowCount: 0 });
  });

  it('follows an updated id when the SET clause changes the id', async () => {
    const row = { id: 'u2' };
    const fake = makeSequencedPool([[{ affectedRows: 1 }, []], [[row], []]]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    await driver.query('UPDATE "user" SET "id" = $1 WHERE "id" = $2 RETURNING *', ['u2', 'u1']);
    expect(fake.calls[1]).toEqual({ sql: 'SELECT * FROM `user` WHERE `id` = ?', params: ['u2'] });
  });

  it('repository-built INSERT and UPDATE never reach MySQL with RETURNING', async () => {
    const fake = makeSequencedPool([
      [{ affectedRows: 1, insertId: 0 }, []],
      [[{ id: 'u1', email: 'a' }], []],
      [{ affectedRows: 1 }, []],
      [[{ id: 'u1', email: 'b' }], []],
    ]);
    const driver = withPool(new MysqlDriver('mysql://x'), fake.pool);
    const builder = new CapabilityQueryBuilder(makeSpecs());
    const cap = { name: 'c', description: 'x', module: 'm', entities: ['user'], input: [], output: [], policies: [], invariants: [] };
    const ins = builder.insert(cap, 'user', { id: 'u1', email: 'a' });
    expect((await driver.query(ins.sql, ins.params)).rows).toEqual([{ id: 'u1', email: 'a' }]);
    const upd = builder.update(cap, 'user', 'u1', { email: 'b' });
    expect((await driver.query(upd.sql, upd.params)).rows).toEqual([{ id: 'u1', email: 'b' }]);
    expect(fake.calls.some((c) => /RETURNING/i.test(c.sql))).toBe(false);
  });
});

describe('toMysqlStatements', () => {
  it('splits on top-level semicolons and drops empty statements', () => {
    expect(toMysqlStatements(';; SELECT 1 ;\n\n SELECT 2')).toEqual(['SELECT 1', 'SELECT 2']);
  });

  it('escapes backticks inside quoted identifiers', () => {
    expect(toMysqlStatements('SELECT "a`b"')).toEqual(['SELECT `a``b`']);
  });
});

describe('resolveSqliteConnection', () => {
  it.each([
    ['file:./data/dev.db', '/proj/data/dev.db'],
    ['sqlite://./data.db', '/proj/data.db'],
    ['data/dev.db', '/proj/data/dev.db'],
    ['file:/abs/dev.db', '/abs/dev.db'],
    ['sqlite:///abs/dev.db', '/abs/dev.db'],
  ])('resolves %j against the project directory', (input, expected) => {
    expect(resolveSqliteConnection(input, '/proj')).toBe(expected);
  });

  it.each(['', ':memory:', 'sqlite://:memory:', 'file::memory:'])('leaves in-memory %j untouched', (input) => {
    expect(resolveSqliteConnection(input, '/proj')).toBe(input);
  });
});

describe('driver connect errors keep their cause', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('SqliteDriver wraps an open failure with the original error as cause', async () => {
    // The parent "directory" is a regular file, so creating the database fails
    const file = join(dir, 'not-a-dir');
    await writeFile(file, '');
    const driver = new SqliteDriver(join(file, 'app.db'));
    const failure = await driver.connect().then(() => null, (err: unknown) => err);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/^Failed to open SQLite database: /);
    expect((failure as Error).cause).toBeInstanceOf(Error);
  });
});
