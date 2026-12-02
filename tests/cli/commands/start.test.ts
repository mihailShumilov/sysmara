import { describe, it, expect, beforeEach } from 'vitest';
import { createCapabilityHandler, parsePaginationParam } from '../../../src/cli/commands/start.js';
import { SysmaraORM } from '../../../src/database/adapters/sysmara-orm/orm.js';
import { createInMemoryDriver } from '../../../src/database/adapters/sysmara-orm/driver.js';
import { ValidationError } from '../../../src/runtime/errors.js';
import type { CapabilitySpec, HandlerContext, SystemSpecs } from '../../../src/types/index.js';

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
    capabilities: [makeCapability()],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

function makeCtx(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    params: {},
    query: {},
    body: null,
    actor: { id: 'anonymous', roles: [], attributes: {} },
    capability: 'list_todos',
    ...overrides,
  };
}

describe('parsePaginationParam', () => {
  it('returns the fallback when the value is absent or empty', () => {
    expect(parsePaginationParam(undefined, 'limit', 50)).toBe(50);
    expect(parsePaginationParam('', 'offset', 0)).toBe(0);
  });

  it('parses non-negative integers', () => {
    expect(parsePaginationParam('0', 'offset', 0)).toBe(0);
    expect(parsePaginationParam('25', 'limit', 50)).toBe(25);
  });

  it.each(['abc', '-1', '1.5', '10abc', ' 5'])('rejects %j with a ValidationError', (raw) => {
    expect(() => parsePaginationParam(raw, 'limit', 50)).toThrow(ValidationError);
  });
});

describe('createCapabilityHandler list operation', () => {
  let orm: SysmaraORM;
  const specs = makeSpecs();

  beforeEach(async () => {
    orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, specs);
    const driver = createInMemoryDriver('sqlite');
    await driver.connect();
    orm.setDriver(driver);
    await orm.applySchema();
  });

  it('lists with valid pagination and direction', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    const result = await handler(makeCtx({ query: { limit: '10', offset: '0', order_by: 'title', order_dir: 'desc' } }));
    expect(result).toEqual({ items: [], count: 0, limit: 10, offset: 0 });
  });

  it('rejects an injected order_dir with a 400 ValidationError', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { order_by: 'title', order_dir: 'ASC; DROP TABLE todo' } })))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a NaN limit instead of passing it through', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { limit: 'abc' } }))).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a negative offset', async () => {
    const handler = createCapabilityHandler(makeCapability(), orm, specs);
    await expect(handler(makeCtx({ query: { offset: '-5' } }))).rejects.toBeInstanceOf(ValidationError);
  });
});
