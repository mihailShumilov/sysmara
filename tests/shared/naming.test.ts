import { describe, it, expect } from 'vitest';
import { toPascalCase, toCamelCase, pluralize } from '../../src/shared/naming.js';
import * as typeUtils from '../../src/scaffold/type-utils.js';

describe('shared/naming', () => {
  it('toPascalCase splits on _ and -', () => {
    expect(toPascalCase('billing_cycle')).toBe('BillingCycle');
    expect(toPascalCase('create-order')).toBe('CreateOrder');
    expect(toPascalCase('user')).toBe('User');
    expect(toPascalCase('a__b')).toBe('AB');
  });

  it('toCamelCase lowercases the first character', () => {
    expect(toCamelCase('billing_cycle')).toBe('billingCycle');
    expect(toCamelCase('User_profile')).toBe('userProfile');
  });

  it('pluralize applies English rules', () => {
    expect(pluralize('category')).toBe('categories');
    expect(pluralize('day')).toBe('days');
    expect(pluralize('box')).toBe('boxes');
    expect(pluralize('status')).toBe('statuses');
    expect(pluralize('branch')).toBe('branches');
    expect(pluralize('post')).toBe('posts');
  });

  it('scaffold/type-utils re-exports the same functions', () => {
    expect(typeUtils.toPascalCase).toBe(toPascalCase);
    expect(typeUtils.toCamelCase).toBe(toCamelCase);
  });
});
