import { describe, it, expect } from 'vitest';
import { isUnique, enumValues, referencedEntity } from '../../src/database/field-helpers.js';
import type { EntityField } from '../../src/types/index.js';

const field = (over: Partial<EntityField>): EntityField => ({ name: 'f', type: 'string', required: true, ...over }) as EntityField;

describe('database/field-helpers', () => {
  it('isUnique', () => {
    expect(isUnique(field({}))).toBe(false);
    expect(isUnique(field({ constraints: [{ type: 'unique' }] as EntityField['constraints'] }))).toBe(true);
  });

  it('enumValues ignores missing and empty enums', () => {
    expect(enumValues(field({}))).toBeUndefined();
    expect(enumValues(field({ constraints: [{ type: 'enum', value: [] }] as EntityField['constraints'] }))).toBeUndefined();
    expect(enumValues(field({ constraints: [{ type: 'enum', value: ['a', 'b'] }] as EntityField['constraints'] }))).toEqual(['a', 'b']);
  });

  it('referencedEntity requires an _id suffix and a declared entity', () => {
    const names = new Set(['user', 'billing_cycle']);
    expect(referencedEntity({ name: 'user_id' }, names)).toBe('user');
    expect(referencedEntity({ name: 'billing_cycle_id' }, names)).toBe('billing_cycle');
    expect(referencedEntity({ name: 'team_id' }, names)).toBeUndefined();
    expect(referencedEntity({ name: 'user' }, names)).toBeUndefined();
    expect(referencedEntity({ name: '_id' }, new Set(['']))).toBe('');
  });
});
