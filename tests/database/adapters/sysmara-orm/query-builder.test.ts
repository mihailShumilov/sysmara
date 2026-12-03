import { describe, it, expect } from 'vitest';
import {
  CapabilityQueryBuilder,
  normalizeOrderDirection,
} from '../../../../src/database/adapters/sysmara-orm/query-builder.js';
import { ValidationError } from '../../../../src/runtime/errors.js';
import type { CapabilitySpec, SystemSpecs } from '../../../../src/types/index.js';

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

describe('normalizeOrderDirection', () => {
  it('accepts asc/desc case-insensitively', () => {
    expect(normalizeOrderDirection('asc')).toBe('ASC');
    expect(normalizeOrderDirection('ASC')).toBe('ASC');
    expect(normalizeOrderDirection('Desc')).toBe('DESC');
    expect(normalizeOrderDirection('DESC')).toBe('DESC');
  });

  it('throws ValidationError (HTTP 400) for anything else', () => {
    for (const bad of ['', 'up', 'ASC; DROP TABLE todo', 'DESC --', 42, null]) {
      expect(() => normalizeOrderDirection(bad)).toThrow(ValidationError);
    }
    try {
      normalizeOrderDirection('sideways');
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).statusCode).toBe(400);
    }
  });
});

describe('CapabilityQueryBuilder.select', () => {
  const builder = new CapabilityQueryBuilder(makeSpecs());

  it('defaults ORDER BY direction to ASC', () => {
    const q = builder.select(makeCapability(), 'todo', { orderBy: 'title' });
    expect(q.sql).toContain('ORDER BY "title" ASC');
  });

  it('normalizes lowercase direction', () => {
    const q = builder.select(makeCapability(), 'todo', { orderBy: 'title', orderDir: 'desc' });
    expect(q.sql).toContain('ORDER BY "title" DESC');
  });

  it('rejects an injected ORDER BY direction instead of interpolating it', () => {
    const injected = 'ASC; DROP TABLE "todo"; --' as unknown as 'ASC';
    expect(() => builder.select(makeCapability(), 'todo', { orderBy: 'title', orderDir: injected }))
      .toThrow(ValidationError);
  });

  it('rejects an invalid direction even without orderBy', () => {
    const injected = 'nope' as unknown as 'ASC';
    expect(() => builder.select(makeCapability(), 'todo', { orderDir: injected }))
      .toThrow(ValidationError);
  });

  it('parameterizes valid limit and offset', () => {
    const q = builder.select(makeCapability(), 'todo', { limit: 10, offset: 5 });
    expect(q.sql).toContain('LIMIT $1 OFFSET $2');
    expect(q.params).toEqual([10, 5]);
  });

  it.each([Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY])('rejects limit %s', (limit) => {
    expect(() => builder.select(makeCapability(), 'todo', { limit })).toThrow(ValidationError);
  });

  it.each([Number.NaN, -3, 0.25])('rejects offset %s', (offset) => {
    expect(() => builder.select(makeCapability(), 'todo', { offset })).toThrow(ValidationError);
  });
});

describe('CapabilityQueryBuilder.select composition', () => {
  const specs = makeSpecs({
    entities: [
      {
        name: 'todo',
        description: 'A todo',
        module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
          { name: 'owner_id', type: 'string', required: true },
        ],
      },
    ],
  });
  const builder = new CapabilityQueryBuilder(specs);

  it('selects every entity column when no fields are given', () => {
    const q = builder.select(makeCapability(), 'todo');
    expect(q.sql).toBe('SELECT "id", "title", "status", "owner_id" FROM "todo"');
    expect(q.params).toEqual([]);
    expect(q.operation).toBe('select');
    expect(q.entity).toBe('todo');
    expect(q.capability).toBe('list_todos');
    expect(q.affected_fields).toEqual(['id', 'title', 'status', 'owner_id']);
  });

  it('selects only the requested fields', () => {
    const q = builder.select(makeCapability(), 'todo', { fields: ['id', 'title'] });
    expect(q.sql).toBe('SELECT "id", "title" FROM "todo"');
    expect(q.affected_fields).toEqual(['id', 'title']);
  });

  it('joins multiple WHERE conditions with AND in insertion order', () => {
    const q = builder.select(makeCapability(), 'todo', { where: { status: 'open', owner_id: 'u1' } });
    expect(q.sql).toBe('SELECT "id", "title", "status", "owner_id" FROM "todo" WHERE "status" = $1 AND "owner_id" = $2');
    expect(q.params).toEqual(['open', 'u1']);
  });

  it('ignores an empty WHERE object', () => {
    expect(builder.select(makeCapability(), 'todo', { where: {} }).sql).not.toContain('WHERE');
  });

  it('numbers LIMIT/OFFSET params after WHERE params, with ORDER BY in between', () => {
    const q = builder.select(makeCapability(), 'todo', {
      where: { status: 'open', owner_id: 'u1' },
      orderBy: 'title',
      orderDir: 'DESC',
      limit: 20,
      offset: 40,
    });
    expect(q.sql).toBe(
      'SELECT "id", "title", "status", "owner_id" FROM "todo" WHERE "status" = $1 AND "owner_id" = $2 ORDER BY "title" DESC LIMIT $3 OFFSET $4',
    );
    expect(q.params).toEqual(['open', 'u1', 20, 40]);
  });

  it('numbers OFFSET as $1 when it is the only parameter', () => {
    const q = builder.select(makeCapability(), 'todo', { offset: 10 });
    expect(q.sql.endsWith('OFFSET $1')).toBe(true);
    expect(q.params).toEqual([10]);
  });

  it('accepts limit 0 and offset 0', () => {
    expect(builder.select(makeCapability(), 'todo', { limit: 0, offset: 0 }).params).toEqual([0, 0]);
  });

  it('rejects an entity the capability does not declare', () => {
    expect(() => builder.select(makeCapability({ entities: ['other'] }), 'todo'))
      .toThrow('Capability "list_todos" does not declare access to entity "todo". Declared entities: [other]');
  });

  it('rejects an entity missing from the specs', () => {
    expect(() => builder.select(makeCapability({ entities: ['ghost'] }), 'ghost'))
      .toThrow('Entity "ghost" not found in system specs.');
  });

  it('rejects unknown selected fields', () => {
    expect(() => builder.select(makeCapability(), 'todo', { fields: ['id', 'secret'] }))
      .toThrow('Fields [secret] are not defined on entity "todo"');
  });

  it('rejects unknown WHERE fields', () => {
    expect(() => builder.select(makeCapability(), 'todo', { where: { 'title" OR 1=1 --': 'x' } }))
      .toThrow(/are not defined on entity "todo"/);
  });

  it('rejects an unknown ORDER BY column', () => {
    expect(() => builder.select(makeCapability(), 'todo', { orderBy: 'title; DROP TABLE todo' }))
      .toThrow(/are not defined on entity "todo"/);
  });
});

describe('CapabilityQueryBuilder unknown fields are validation errors (HTTP 400)', () => {
  const builder = new CapabilityQueryBuilder(makeSpecs());

  function caught(fn: () => unknown): ValidationError {
    try {
      fn();
    } catch (err) {
      if (err instanceof ValidationError) return err;
      throw err;
    }
    throw new Error('expected a ValidationError');
  }

  it('WHERE on an unknown field names the fields in details', () => {
    const err = caught(() => builder.select(makeCapability(), 'todo', { where: { nope: 1, title: 'x' } }));
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.details).toEqual({ entity: 'todo', fields: ['nope'] });
  });

  it('ORDER BY an unknown column', () => {
    const err = caught(() => builder.select(makeCapability(), 'todo', { orderBy: 'nope' }));
    expect(err.details).toEqual({ entity: 'todo', fields: ['nope'] });
  });

  it('selected fields, INSERT and UPDATE keys', () => {
    const cap = makeCapability({ name: 'create_todo' });
    expect(caught(() => builder.select(makeCapability(), 'todo', { fields: ['secret'] })).details)
      .toEqual({ entity: 'todo', fields: ['secret'] });
    expect(caught(() => builder.insert(cap, 'todo', { title: 'a', bogus: 1, other: 2 })).details)
      .toEqual({ entity: 'todo', fields: ['bogus', 'other'] });
    expect(caught(() => builder.update(cap, 'todo', '1', { bogus: 1 })).details)
      .toEqual({ entity: 'todo', fields: ['bogus'] });
  });
});

describe('CapabilityQueryBuilder write queries', () => {
  const builder = new CapabilityQueryBuilder(makeSpecs());
  const cap = makeCapability({ name: 'create_todo' });

  it('selectById selects all columns with a single $1 param and LIMIT 1', () => {
    const q = builder.selectById(cap, 'todo', 't1');
    expect(q.sql).toBe('SELECT "id", "title" FROM "todo" WHERE "id" = $1 LIMIT 1');
    expect(q.params).toEqual(['t1']);
    expect(q.operation).toBe('select');
  });

  it('insert lists columns and numbered placeholders and returns the row', () => {
    const q = builder.insert(cap, 'todo', { id: 't1', title: 'Write tests' });
    expect(q.sql).toBe('INSERT INTO "todo" ("id", "title") VALUES ($1, $2) RETURNING *');
    expect(q.params).toEqual(['t1', 'Write tests']);
    expect(q.operation).toBe('insert');
    expect(q.affected_fields).toEqual(['id', 'title']);
  });

  it('insert rejects fields not on the entity', () => {
    expect(() => builder.insert(cap, 'todo', { title: 'x', owner: 'u1' })).toThrow('Fields [owner]');
  });

  it('update numbers SET params first and the id last', () => {
    const q = builder.update(cap, 'todo', 't1', { title: 'Renamed' });
    expect(q.sql).toBe('UPDATE "todo" SET "title" = $1 WHERE "id" = $2 RETURNING *');
    expect(q.params).toEqual(['Renamed', 't1']);
    expect(q.affected_fields).toEqual(['title', 'id']);
  });

  it('update with no data is rejected before reaching the database', () => {
    expect(() => builder.update(cap, 'todo', 't1', {})).toThrow(ValidationError);
    expect(() => builder.update(cap, 'todo', 't1', {})).toThrow('Update of "todo" requires at least one field to set');
  });

  it('delete targets the id with $1', () => {
    const q = builder.delete(cap, 'todo', 't1');
    expect(q.sql).toBe('DELETE FROM "todo" WHERE "id" = $1');
    expect(q.params).toEqual(['t1']);
    expect(q.affected_fields).toEqual(['id']);
  });

  it('delete enforces capability entity access', () => {
    expect(() => builder.delete(makeCapability({ entities: [] }), 'todo', 't1')).toThrow(/does not declare access/);
  });
});
