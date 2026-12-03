import { describe, it, expect } from 'vitest';
import { defaultForField } from '../../src/model/capability-plans.js';

describe('defaultForField', () => {
  it('uses the first enum constraint value first', () => {
    expect(
      defaultForField({ name: 'status', type: 'string', description: 'a | b', constraints: [{ type: 'enum', value: ['draft', 'live'] }] }),
    ).toBe('draft');
  });

  it('uses the first value of a pipe-separated description', () => {
    expect(defaultForField({ name: 'state', type: 'string', description: 'pending | in_progress | done' })).toBe('pending');
    expect(defaultForField({ name: 'state', type: 'string', description: 'open|closed' })).toBe('open');
  });

  it('ignores descriptions that do not start with a pipe-separated word', () => {
    // A pipe later in the text, or a first value that is not a word, is not a value list
    expect(defaultForField({ name: 'note', type: 'string', description: 'Either a | b' })).toBe('');
    expect(defaultForField({ name: 'note', type: 'string', description: 'in-progress | done' })).toBe('');
    expect(defaultForField({ name: 'count', type: 'number', description: 'plain text' })).toBe(0);
  });

  it('ignores an empty enum constraint and falls back to the description', () => {
    expect(defaultForField({ name: 'kind', type: 'string', description: 'x | y', constraints: [{ type: 'enum', value: [] }] })).toBe('x');
  });

  it('applies name heuristics, then the type default', () => {
    expect(defaultForField({ name: 'Status', type: 'string' })).toBe('pending');
    expect(defaultForField({ name: 'role', type: 'string' })).toBe('user');
    expect(defaultForField({ name: 'kind', type: 'string' })).toBe('default');
    expect(defaultForField({ name: 'title', type: 'text' })).toBe('');
    expect(defaultForField({ name: 'n', type: 'Integer' })).toBe(0);
    expect(defaultForField({ name: 'flag', type: 'bool' })).toBe(false);
    expect(defaultForField({ name: 'at', type: 'date' })).toBe('');
  });
});
