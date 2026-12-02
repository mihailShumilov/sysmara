import { describe, it, expect } from 'vitest';
import {
  DEFAULT_OPERATION_LOG_MAX_ENTRIES,
  OperationLog,
} from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import type { OperationLogEntry } from '../../../../src/database/adapters/sysmara-orm/operation-log.js';
import { SysmaraORM } from '../../../../src/database/adapters/sysmara-orm/orm.js';
import type { SystemSpecs } from '../../../../src/types/index.js';

function makeEntry(
  n: number,
  overrides: Partial<Omit<OperationLogEntry, 'id' | 'timestamp'>> = {},
): Omit<OperationLogEntry, 'id' | 'timestamp'> {
  return {
    capability: `cap_${n}`,
    entity: n % 2 === 0 ? 'even' : 'odd',
    operation: 'select',
    invariants_checked: [],
    affected_fields: [],
    duration_ms: 0,
    affected_rows: 0,
    sql_template: 'SELECT 1',
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [],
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

describe('OperationLog', () => {
  it('defaults to a cap of 1000 entries', () => {
    expect(DEFAULT_OPERATION_LOG_MAX_ENTRIES).toBe(1000);
    const log = new OperationLog();
    expect(log.maxEntries).toBe(1000);
    for (let i = 0; i < 1005; i++) log.record(makeEntry(i));
    expect(log.size()).toBe(1000);
    expect(log.getAll()[0]?.capability).toBe('cap_5');
    expect(log.getDroppedCount()).toBe(5);
  });

  it('drops the oldest entries first and keeps chronological order', () => {
    const log = new OperationLog({ maxEntries: 3 });
    for (let i = 1; i <= 5; i++) log.record(makeEntry(i));
    expect(log.size()).toBe(3);
    expect(log.getAll().map((e) => e.capability)).toEqual(['cap_3', 'cap_4', 'cap_5']);
    expect(log.getByEntity('odd').map((e) => e.capability)).toEqual(['cap_3', 'cap_5']);
    expect(log.getByCapability('cap_1')).toEqual([]);
    expect(log.getByOperation('select')).toHaveLength(3);
  });

  it('keeps entry ids unique across wrap-around', () => {
    const log = new OperationLog({ maxEntries: 2 });
    const ids = [1, 2, 3, 4].map((i) => log.record(makeEntry(i)).id.split('_')[1]);
    expect(ids).toEqual(['1', '2', '3', '4']);
  });

  it('clear() empties the buffer and resets counters', () => {
    const log = new OperationLog({ maxEntries: 2 });
    for (let i = 1; i <= 4; i++) log.record(makeEntry(i));
    log.clear();
    expect(log.size()).toBe(0);
    expect(log.getDroppedCount()).toBe(0);
    log.record(makeEntry(9));
    expect(log.getAll().map((e) => e.capability)).toEqual(['cap_9']);
  });

  it('allows an explicitly unbounded log', () => {
    const log = new OperationLog({ maxEntries: Number.POSITIVE_INFINITY });
    for (let i = 0; i < 1500; i++) log.record(makeEntry(i));
    expect(log.size()).toBe(1500);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects maxEntries %s', (maxEntries) => {
    expect(() => new OperationLog({ maxEntries })).toThrow(RangeError);
  });
});

describe('SysmaraORM operation log cap', () => {
  it('passes operationLogMaxEntries through to the log', () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs(), {
      operationLogMaxEntries: 7,
    });
    expect(orm.getOperationLogCapacity()).toBe(7);
  });

  it('defaults to the standard cap', () => {
    const orm = new SysmaraORM({ adapter: 'sysmara-orm', provider: 'sqlite' }, makeSpecs());
    expect(orm.getOperationLogCapacity()).toBe(DEFAULT_OPERATION_LOG_MAX_ENTRIES);
  });
});

describe('OperationLog construction and queries', () => {
  it.each([0, -1, 1.5, Number.NaN])('rejects maxEntries %s with a RangeError', (maxEntries) => {
    expect(() => new OperationLog({ maxEntries })).toThrow(RangeError);
  });

  it('record() fills in a sequential id and an ISO timestamp', () => {
    const log = new OperationLog();
    const first = log.record(makeEntry(1));
    const second = log.record(makeEntry(2));
    expect(first.id).toMatch(/^op_1_\d+$/);
    expect(second.id).toMatch(/^op_2_\d+$/);
    expect(new Date(first.timestamp).toISOString()).toBe(first.timestamp);
    expect(first.capability).toBe('cap_1');
  });

  it('getAll() returns a copy that callers cannot use to mutate the log', () => {
    const log = new OperationLog();
    log.record(makeEntry(1));
    log.getAll().pop();
    expect(log.size()).toBe(1);
  });

  it('filters by operation in chronological order across a wrap-around', () => {
    const log = new OperationLog({ maxEntries: 3 });
    log.record(makeEntry(1, { operation: 'insert' }));
    log.record(makeEntry(2, { operation: 'update' }));
    log.record(makeEntry(3, { operation: 'insert' }));
    log.record(makeEntry(4, { operation: 'insert' }));
    expect(log.getByOperation('insert').map((e) => e.capability)).toEqual(['cap_3', 'cap_4']);
    expect(log.getByOperation('update').map((e) => e.capability)).toEqual(['cap_2']);
    expect(log.getByOperation('delete')).toEqual([]);
  });

  it('a capacity of 1 keeps only the latest entry', () => {
    const log = new OperationLog({ maxEntries: 1 });
    log.record(makeEntry(1));
    log.record(makeEntry(2));
    log.record(makeEntry(3));
    expect(log.getAll().map((e) => e.capability)).toEqual(['cap_3']);
    expect(log.getDroppedCount()).toBe(2);
  });
});
