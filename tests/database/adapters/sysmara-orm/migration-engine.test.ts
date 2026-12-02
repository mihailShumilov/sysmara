import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MigrationEngine } from '../../../../src/database/adapters/sysmara-orm/migration-engine.js';
import { SqliteDriver } from '../../../../src/database/adapters/sysmara-orm/driver.js';
import { generateSchema } from '../../../../src/database/adapters/sysmara-orm/schema-generator.js';
import type { EntitySpec, EntityField, SystemSpecs } from '../../../../src/types/index.js';

function makeEntity(name: string, fields: EntityField[]): EntitySpec {
  return { name, description: `Entity ${name}`, module: 'core', fields };
}

const id: EntityField = { name: 'id', type: 'string', required: true };
const title: EntityField = { name: 'title', type: 'string', required: true };

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [makeEntity('post', [id, title])],
    capabilities: [
      { name: 'create_post', description: 'x', module: 'core', entities: ['post'], input: [], output: [], policies: [], invariants: [] },
      { name: 'list_posts', description: 'x', module: 'core', entities: ['post'], input: [], output: [], policies: [], invariants: [] },
      { name: 'create_tag', description: 'x', module: 'core', entities: ['tag'], input: [], output: [], policies: [], invariants: [] },
    ],
    policies: [
      { name: 'writers', description: 'x', actor: 'user', capabilities: ['create_post'], conditions: [], effect: 'allow' },
    ],
    invariants: [
      { name: 'post_title_not_empty', description: 'x', entity: 'post', rule: 'title must not be empty', severity: 'error', enforcement: 'runtime' },
    ],
    modules: [
      { name: 'core', description: 'x', entities: ['post'], capabilities: ['create_post'], allowedDependencies: [], forbiddenDependencies: [] },
    ],
    flows: [
      { name: 'on_post', description: 'x', trigger: 'create_post', module: 'core', steps: [] },
    ],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

const engine = new MigrationEngine('postgresql');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MigrationEngine.diff', () => {
  it('returns an empty low-risk plan when nothing changed', () => {
    expect(engine.diff(makeSpecs(), makeSpecs())).toEqual({
      steps: [],
      affectedCapabilities: [],
      affectedInvariants: [],
      riskLevel: 'low',
      requiresReview: false,
    });
  });

  it('emits create_table for a new entity (low risk)', () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, title]), makeEntity('tag', [id])] });
    const plan = engine.diff(makeSpecs(), next);
    expect(plan.steps).toEqual([
      {
        action: 'create_table',
        entity: 'tag',
        details: 'Create new table "tag" with fields: id',
        sql: '-- CREATE TABLE "tag" ("id" /* string, NOT NULL */); -- See full schema for complete DDL',
      },
    ]);
    expect(plan.affectedCapabilities).toEqual(['create_tag']);
    expect(plan.riskLevel).toBe('low');
    expect(plan.requiresReview).toBe(false);
  });

  it('emits drop_table for a removed entity (critical, requires review)', () => {
    const plan = engine.diff(makeSpecs(), makeSpecs({ entities: [] }));
    expect(plan.steps).toEqual([
      { action: 'drop_table', entity: 'post', details: 'Drop table "post" — entity removed from specs', sql: 'DROP TABLE IF EXISTS "post" CASCADE;' },
    ]);
    expect(plan.riskLevel).toBe('critical');
    expect(plan.requiresReview).toBe(true);
  });

  it('emits add_column for a new field (low risk)', () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, title, { name: 'views', type: 'integer', required: true }])] });
    const plan = engine.diff(makeSpecs(), next);
    expect(plan.steps).toEqual([
      {
        action: 'add_column',
        entity: 'post',
        field: 'views',
        details: 'Add column "views" (integer NOT NULL) to "post"',
        sql: 'ALTER TABLE "post" ADD COLUMN "views" /* integer */ NOT NULL;',
      },
    ]);
    expect(plan.riskLevel).toBe('low');
  });

  it('emits drop_column for a removed field (high risk)', () => {
    const plan = engine.diff(makeSpecs(), makeSpecs({ entities: [makeEntity('post', [id])] }));
    expect(plan.steps).toEqual([
      { action: 'drop_column', entity: 'post', field: 'title', details: 'Drop column "title" from "post"', sql: 'ALTER TABLE "post" DROP COLUMN "title";' },
    ]);
    expect(plan.riskLevel).toBe('high');
    expect(plan.requiresReview).toBe(true);
  });

  it('emits alter_column for a type and required change (medium risk)', () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, { name: 'title', type: 'text', required: false }])] });
    const plan = engine.diff(makeSpecs(), next);
    expect(plan.steps).toEqual([
      {
        action: 'alter_column',
        entity: 'post',
        field: 'title',
        details: 'Alter column "title" on "post": type: string → text, required: true → false',
        sql: '-- ALTER TABLE "post" ALTER COLUMN "title" — type: string → text, required: true → false;',
      },
    ]);
    expect(plan.riskLevel).toBe('medium');
    expect(plan.requiresReview).toBe(false);
  });

  it('orders steps create, drop, then per-entity add/drop/alter', () => {
    const prev = makeSpecs({ entities: [makeEntity('post', [id, title]), makeEntity('old', [id])] });
    const next = makeSpecs({
      entities: [
        makeEntity('post', [id, { name: 'title', type: 'text', required: true }, { name: 'body', type: 'text', required: false }]),
        makeEntity('tag', [id]),
      ],
    });
    const plan = engine.diff(prev, next);
    expect(plan.steps.map((s) => `${s.action}:${s.entity}${s.field ? '.' + s.field : ''}`)).toEqual([
      'create_table:tag',
      'drop_table:old',
      'add_column:post.body',
      'alter_column:post.title',
    ]);
    expect(plan.riskLevel).toBe('critical');
  });

  it('lists affected capabilities and invariants sorted, from the next specs', () => {
    const plan = engine.diff(makeSpecs(), makeSpecs({ entities: [makeEntity('post', [id])] }));
    expect(plan.affectedCapabilities).toEqual(['create_post', 'list_posts']);
    expect(plan.affectedInvariants).toEqual(['post_title_not_empty']);
  });
});

describe('MigrationEngine.generateSQL', () => {
  const next = makeSpecs({ entities: [makeEntity('post', [id, { name: 'body', type: 'text', required: false }])] });

  function sqlFor(provider: 'postgresql' | 'mysql' | 'sqlite'): string {
    const migration = new MigrationEngine(provider);
    return migration.generateSQL(migration.diff(makeSpecs(), next));
  }

  it('wraps the steps in a transaction with a risk header', () => {
    expect(sqlFor('postgresql')).toMatchInlineSnapshot(`
      "-- ============================================================
      -- SYSMARA ORM MIGRATION
      -- Provider: postgresql
      -- Generated at: 2026-01-02T03:04:05.000Z
      -- Risk level: high
      -- Requires review: true
      -- Steps: 2
      -- Affected capabilities: create_post, list_posts
      -- Affected invariants: post_title_not_empty
      -- ============================================================

      BEGIN;

      -- Step 1: Add column "body" (text) to "post"
      ALTER TABLE "post" ADD COLUMN "body" /* text */;

      -- Step 2: Drop column "title" from "post"
      ALTER TABLE "post" DROP COLUMN "title";

      COMMIT;
      "
    `);
  });

  it.each(['mysql', 'sqlite'] as const)('emits the same statements for %s, differing only in the header', (provider) => {
    expect(sqlFor(provider)).toBe(sqlFor('postgresql').replace('-- Provider: postgresql', `-- Provider: ${provider}`));
  });

  it('reports "none" for empty affected lists', () => {
    const sql = engine.generateSQL(engine.diff(makeSpecs(), makeSpecs()));
    expect(sql).toContain('-- Affected capabilities: none\n-- Affected invariants: none');
    expect(sql).toContain('BEGIN;\n\nCOMMIT;\n');
  });
});

describe('MigrationEngine.analyzeImpact', () => {
  it('resolves modules, policies, flows, tests and artifacts touched by the plan', () => {
    const specs = makeSpecs({ entities: [makeEntity('post', [id])] });
    const plan = engine.diff(makeSpecs(), specs);
    expect(engine.analyzeImpact(plan, specs)).toEqual({
      target: 'database:migration',
      targetType: 'entity',
      affectedModules: ['core'],
      affectedInvariants: ['post_title_not_empty'],
      affectedPolicies: ['writers'],
      affectedCapabilities: ['create_post', 'list_posts'],
      affectedRoutes: [],
      affectedFlows: ['on_post'],
      affectedFiles: [],
      affectedTests: ['tests/create_post.test.ts', 'tests/list_posts.test.ts'],
      generatedArtifacts: [
        'metadata/create_post.json',
        'metadata/list_posts.json',
        'routes/create_post.ts',
        'routes/list_posts.ts',
        'sysmara-orm/schema/post.sql',
      ],
    });
  });
});

describe('MigrationEngine SQL applied to SQLite (known bugs)', () => {
  async function applyMigration(prev: SystemSpecs, next: SystemSpecs): Promise<SqliteDriver> {
    const driver = new SqliteDriver(':memory:');
    await driver.connect();
    await driver.exec(generateSchema(prev, 'sqlite'));
    const migration = new MigrationEngine('sqlite');
    await driver.exec(migration.generateSQL(migration.diff(prev, next)));
    return driver;
  }

  it('applies an optional add_column', async () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, title, { name: 'body', type: 'text', required: false }])] });
    const driver = await applyMigration(makeSpecs(), next);
    try {
      const { rows } = await driver.query(`SELECT name FROM pragma_table_info('post')`);
      expect(rows.map((r) => r.name)).toContain('body');
    } finally {
      await driver.disconnect();
    }
  });

  // BUG: migration-engine.ts diff() (~line 170) emits create_table steps as SQL
  // *comments*, so applying a generated migration never creates new tables.
  it.fails('creates tables for new entities', async () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, title]), makeEntity('tag', [id])] });
    const driver = await applyMigration(makeSpecs(), next);
    try {
      const { rows } = await driver.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tag'`);
      expect(rows).toHaveLength(1);
    } finally {
      await driver.disconnect();
    }
  });

  // BUG: migration-engine.ts diff() (~line 183) always emits `DROP TABLE ... CASCADE`,
  // which is a syntax error on SQLite (and MySQL ignores it), regardless of provider.
  it.fails('drops removed tables on SQLite', async () => {
    const driver = await applyMigration(makeSpecs(), makeSpecs({ entities: [] }));
    await driver.disconnect();
  });

  // BUG: migration-engine.ts diff() (~line 206) emits the column type only inside a
  // comment (`ADD COLUMN "x" /* integer */`), so Postgres rejects it and SQLite
  // creates an untyped column.
  it.fails('emits a real column type for add_column', () => {
    const next = makeSpecs({ entities: [makeEntity('post', [id, title, { name: 'views', type: 'integer', required: false }])] });
    const step = new MigrationEngine('postgresql').diff(makeSpecs(), next).steps[0];
    expect(step?.sql).toMatch(/ADD COLUMN "views" INTEGER/);
  });
});
