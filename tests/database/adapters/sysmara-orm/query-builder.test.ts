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
