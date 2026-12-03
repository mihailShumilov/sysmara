import { describe, it, expect } from 'vitest';
import { toPascalCase, toCamelCase, pluralize, tsPropertyKey, tsPropertyAccess, tsStringLiteral, tsCommentText } from '../../src/shared/naming.js';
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

describe('tsPropertyKey / tsPropertyAccess', () => {
  it('leaves valid identifiers bare', () => {
    expect(tsPropertyKey('due_date')).toBe('due_date');
    expect(tsPropertyKey('$x1')).toBe('$x1');
    expect(tsPropertyAccess('obj', 'title')).toBe('obj.title');
  });

  it('quotes names that are not identifiers', () => {
    expect(tsPropertyKey('due-date')).toBe('"due-date"');
    expect(tsPropertyKey("won't")).toBe('"won\'t"');
    expect(tsPropertyKey('1st')).toBe('"1st"');
    expect(tsPropertyAccess('obj', 'due-date')).toBe('obj["due-date"]');
  });
});

describe('tsStringLiteral', () => {
  it.each([
    ['plain', "'plain'"],
    ["it's", "'it\\'s'"],
    ['a"b', `'a"b'`],
    ['back\\slash', "'back\\\\slash'"],
    ['line\nbreak', "'line\\nbreak'"],
  ])('%j → %s', (value, expected) => {
    expect(tsStringLiteral(value)).toBe(expected);
  });

  it('round-trips through the JavaScript parser', () => {
    for (const value of ["it's", 'a"b', 'x\\\'y', '\\"', '/a/b/']) {
      expect(new Function(`return ${tsStringLiteral(value)};`)()).toBe(value);
    }
  });
});

describe('tsCommentText', () => {
  it('breaks up comment terminators', () => {
    expect(tsCommentText('ends */ here')).toBe('ends *\\/ here');
    expect(tsCommentText('no terminator')).toBe('no terminator');
  });
});
