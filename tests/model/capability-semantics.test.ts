import { describe, it, expect } from 'vitest';
import {
  VERB_RULES,
  resolveCapability,
  matchVerbRule,
  pluralizeResource,
  resourceBasePath,
  sqlOperationOf,
  CAPABILITY_OPERATIONS,
} from '../../src/model/capability-semantics.js';
import * as root from '../../src/index.js';
import type { CapabilitySpec } from '../../src/types/index.js';

function makeCap(overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name: 'get_post',
    description: 'test',
    module: 'content',
    entities: ['post', 'post_tag'],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

describe('VERB_RULES', () => {
  it('uses lower-case prefixes with a trailing underscore', () => {
    for (const rule of VERB_RULES) {
      for (const prefix of rule.prefixes) {
        expect(prefix).toMatch(/^[a-z]+(_[a-z]+)*_$/);
      }
    }
  });

  it('never lists a prefix twice', () => {
    const all = VERB_RULES.flatMap((r) => r.prefixes);
    expect(new Set(all).size).toBe(all.length);
  });

  it('gives every transition rule a target value and a PATCH item-verb route', () => {
    for (const rule of VERB_RULES.filter((r) => r.operation === 'transition')) {
      expect(rule.to).toBeTruthy();
      expect(rule.method).toBe('PATCH');
      expect(rule.shape).toBe('item-verb');
    }
  });

  it('matches get_all_ as list before get_ as read', () => {
    expect(matchVerbRule('get_all_posts')?.operation).toBe('list');
    expect(matchVerbRule('get_post')?.operation).toBe('read');
  });

  it('requires the trailing underscore (addendum_ is not add_)', () => {
    expect(matchVerbRule('addendum_post')).toBeUndefined();
    expect(matchVerbRule('pinpoint_post')).toBeUndefined();
  });

  it('is case-insensitive', () => {
    expect(matchVerbRule('Create_Post')?.operation).toBe('create');
  });
});

describe('resolveCapability', () => {
  it.each([
    ['create_post', 'create', 'POST', '/posts'],
    ['list_posts', 'list', 'GET', '/posts'],
    ['get_post', 'read', 'GET', '/posts/:id'],
    ['update_post', 'update', 'PUT', '/posts/:id'],
    ['delete_post', 'delete', 'DELETE', '/posts/:id'],
    ['publish_post', 'transition', 'PATCH', '/posts/:id/publish'],
    ['assign_post', 'transition', 'PATCH', '/posts/:id/assign'],
    ['unban_post', 'transition', 'PATCH', '/posts/:id/unban'],
    ['tag_post', 'associate', 'POST', '/posts/:id/tag'],
    ['kick_post', 'dissociate', 'POST', '/posts/:id/kick'],
    ['frobnicate_post', 'custom', 'POST', '/frobnicate-post'],
  ])('%s → %s %s %s', (name, operation, method, path) => {
    const resolved = resolveCapability(makeCap({ name }));
    expect(resolved.operation).toBe(operation);
    expect(resolved.route).toEqual({ method, path });
    expect(resolved.origin).toBe('inferred');
  });

  it('returns a status transition for transition verbs', () => {
    expect(resolveCapability(makeCap({ name: 'ban_post' })).transition).toEqual({ field: 'status', to: 'banned' });
    expect(resolveCapability(makeCap({ name: 'unblock_post' })).transition).toEqual({ field: 'status', to: 'active' });
  });

  it('maps submit_*_for_review to in_review', () => {
    expect(resolveCapability(makeCap({ name: 'submit_post_for_review' })).transition).toEqual({ field: 'status', to: 'in_review' });
  });

  it('omits transition for non-transition operations', () => {
    expect(resolveCapability(makeCap({ name: 'get_post' })).transition).toBeUndefined();
  });

  it('falls back to /resources when the capability has no entities', () => {
    expect(resolveCapability(makeCap({ name: 'create_widget', entities: [] })).route.path).toBe('/resources');
  });
});

describe('resolveCapability with explicit spec fields', () => {
  it('uses an explicit route verbatim and marks origin spec', () => {
    const resolved = resolveCapability(makeCap({ name: 'get_post', route: { method: 'GET', path: '/p/:slug' } }));
    expect(resolved).toEqual({ operation: 'read', route: { method: 'GET', path: '/p/:slug' }, origin: 'spec' });
  });

  it('derives the route from an explicit operation when no route is given', () => {
    expect(resolveCapability(makeCap({ name: 'frobnicate_post', operation: 'update' })).route).toEqual({ method: 'PUT', path: '/posts/:id' });
    expect(resolveCapability(makeCap({ name: 'frobnicate_post', operation: 'list' })).route).toEqual({ method: 'GET', path: '/posts' });
    expect(resolveCapability(makeCap({ name: 'get_post', operation: 'custom' })).route).toEqual({ method: 'POST', path: '/get-post' });
  });

  it('lets an explicit operation override the verb rule', () => {
    const resolved = resolveCapability(makeCap({ name: 'publish_post', operation: 'create' }));
    expect(resolved.operation).toBe('create');
    expect(resolved.route).toEqual({ method: 'POST', path: '/posts' });
    expect(resolved.transition).toBeUndefined();
    expect(resolved.origin).toBe('spec');
  });

  it('treats a declared transition as a transition operation', () => {
    const resolved = resolveCapability(makeCap({ name: 'promote_post', transition: { field: 'tier', to: 'gold' } }));
    expect(resolved.operation).toBe('transition');
    expect(resolved.route).toEqual({ method: 'PATCH', path: '/posts/:id/promote' });
    expect(resolved.transition).toEqual({ field: 'tier', to: 'gold' });
  });

  it('overrides only the transition target of an inferred transition verb', () => {
    const resolved = resolveCapability(makeCap({ name: 'publish_post', transition: { field: 'state', to: 'live' } }));
    expect(resolved.route).toEqual({ method: 'PATCH', path: '/posts/:id/publish' });
    expect(resolved.transition).toEqual({ field: 'state', to: 'live' });
  });

  it('keeps the inferred target when operation transition is declared on a transition verb', () => {
    const resolved = resolveCapability(makeCap({ name: 'archive_post', operation: 'transition' }));
    expect(resolved.transition).toEqual({ field: 'status', to: 'archived' });
  });
});

describe('helpers', () => {
  it('pluralizes naively', () => {
    expect(pluralizeResource('post')).toBe('posts');
    expect(pluralizeResource('status')).toBe('status');
    expect(resourceBasePath({ entities: ['approval_request'] })).toBe('/approval_requests');
  });

  it('maps every operation to a SQL operation', () => {
    const map = Object.fromEntries(CAPABILITY_OPERATIONS.map((op) => [op, sqlOperationOf(op)]));
    expect(map).toEqual({
      create: 'insert',
      read: 'select',
      list: 'select',
      update: 'update',
      delete: 'delete',
      transition: 'update',
      associate: 'insert',
      dissociate: 'delete',
      custom: 'select',
    });
  });

  it('is exported from the package root', () => {
    expect(root.resolveCapability).toBe(resolveCapability);
    expect(root.VERB_RULES).toBe(VERB_RULES);
  });
});
