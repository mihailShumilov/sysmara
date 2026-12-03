import { describe, it, expect } from 'vitest';
import { buildTimestamp, migrationTimestamp } from '../../src/shared/build-time.js';

describe('shared/build-time buildTimestamp', () => {
  it('derives the timestamp from SOURCE_DATE_EPOCH (seconds since the epoch)', () => {
    expect(buildTimestamp({ SOURCE_DATE_EPOCH: '1700000000' })).toBe('2023-11-14T22:13:20.000Z');
    expect(buildTimestamp({ SOURCE_DATE_EPOCH: '0' })).toBe('1970-01-01T00:00:00.000Z');
    expect(buildTimestamp({ SOURCE_DATE_EPOCH: ' 1700000000\n' })).toBe('2023-11-14T22:13:20.000Z');
  });

  it('uses the current time when SOURCE_DATE_EPOCH is unset or empty', () => {
    for (const env of [{}, { SOURCE_DATE_EPOCH: '' }]) {
      const before = Date.now();
      const stamp = Date.parse(buildTimestamp(env));
      expect(stamp).toBeGreaterThanOrEqual(before - 1);
      expect(stamp).toBeLessThanOrEqual(Date.now() + 1);
    }
  });

  it.each(['abc', '-1', '1.5', '1e9', '99999999999999999'])('rejects a malformed SOURCE_DATE_EPOCH %j', (value) => {
    expect(() => buildTimestamp({ SOURCE_DATE_EPOCH: value })).toThrow(/SOURCE_DATE_EPOCH/);
  });

  it('reads process.env by default', () => {
    const saved = process.env.SOURCE_DATE_EPOCH;
    process.env.SOURCE_DATE_EPOCH = '86400';
    try {
      expect(buildTimestamp()).toBe('1970-01-02T00:00:00.000Z');
    } finally {
      if (saved === undefined) delete process.env.SOURCE_DATE_EPOCH;
      else process.env.SOURCE_DATE_EPOCH = saved;
    }
  });
});

describe('shared/build-time migrationTimestamp', () => {
  it('formats an instant as 14 UTC digits', () => {
    expect(migrationTimestamp(new Date('2023-11-14T22:13:20.123Z'))).toBe('20231114221320');
  });

  it('uses the wall clock, not SOURCE_DATE_EPOCH', () => {
    const before = migrationTimestamp(new Date());
    expect(migrationTimestamp()).toMatch(/^\d{14}$/);
    expect(migrationTimestamp() >= before).toBe(true);
  });
});
