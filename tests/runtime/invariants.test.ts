import { describe, it, expect } from 'vitest';
import { checkInvariants } from '../../src/runtime/invariants.js';
import type { InvariantRegistry } from '../../src/runtime/invariants.js';
import { InvariantViolationError, SysmaraError } from '../../src/runtime/errors.js';
import * as root from '../../src/index.js';

const registry: InvariantRegistry = {
  title_not_empty: (r) => (r.title === '' ? { invariant: 'title_not_empty', message: 'Title must not be empty', severity: 'error' } : null),
  short_title: (r) => (typeof r.title === 'string' && r.title.length < 3 ? { invariant: 'short_title', message: 'Short title', severity: 'warning' } : null),
  no_message: () => ({ invariant: 'no_message', message: '', severity: 'error' }),
};

describe('checkInvariants', () => {
  it('returns no violations for a valid record and checks nothing without names', () => {
    expect(checkInvariants(['title_not_empty', 'short_title'], { title: 'Hello' }, registry)).toEqual([]);
    expect(checkInvariants([], { title: '' }, registry)).toEqual([]);
  });

  it('returns warning-severity violations without throwing', () => {
    expect(checkInvariants(['short_title'], { title: 'Hi' }, registry)).toEqual([
      { invariant: 'short_title', message: 'Short title', severity: 'warning' },
    ]);
  });

  it('throws InvariantViolationError (422 INVARIANT_VIOLATION) for the first error-severity violation', () => {
    try {
      checkInvariants(['short_title', 'title_not_empty', 'no_message'], { title: '' }, registry);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(InvariantViolationError);
      expect(err).toBeInstanceOf(SysmaraError);
      const e = err as InvariantViolationError;
      expect(e.statusCode).toBe(422);
      expect(e.code).toBe('INVARIANT_VIOLATION');
      expect(e.message).toBe('Title must not be empty');
      expect(e.details).toEqual({ invariant: 'title_not_empty' });
    }
  });

  it('falls back to a generic message when the violation has none', () => {
    expect(() => checkInvariants(['no_message'], {}, registry)).toThrow('Invariant "no_message" is violated');
  });

  it('fails closed when a named invariant has no validator', () => {
    expect(() => checkInvariants(['toString'], {}, registry)).toThrow(
      'No validator for invariant "toString". Run "sysmara build" to regenerate app/generated/invariants-index.ts.',
    );
  });

  it('is exported from the package root with its error', () => {
    expect(root.checkInvariants).toBe(checkInvariants);
    expect(root.InvariantViolationError).toBe(InvariantViolationError);
  });
});
