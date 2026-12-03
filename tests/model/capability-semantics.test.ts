import { describe, it, expect } from 'vitest';
import {
  VERB_RULES,
  resolveCapability,
  matchVerbRule,
  pluralizeResource,
  resourceBasePath,
  sqlOperationOf,
  CAPABILITY_OPERATIONS,
  resolveAssociation,
  resolveIdParam,
  indexEntities,
} from '../../src/model/capability-semantics.js';
import * as root from '../../src/index.js';
import * as model from '../../src/model/index.js';
import type { CapabilitySpec, EntitySpec } from '../../src/types/index.js';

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
    expect(resolved.origin).toEqual({ operation: 'inferred', route: 'inferred', transition: 'inferred' });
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
    expect(resolved).toEqual({
      operation: 'read',
      route: { method: 'GET', path: '/p/:slug' },
      idParam: 'slug',
      // only the route is declared: the operation is still inferred from the verb
      origin: { operation: 'inferred', route: 'spec', transition: 'inferred' },
    });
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
    expect(resolved.origin).toEqual({ operation: 'spec', route: 'inferred', transition: 'inferred' });
  });

  it('treats a declared transition as a transition operation', () => {
    const resolved = resolveCapability(makeCap({ name: 'promote_post', transition: { field: 'tier', to: 'gold' } }));
    expect(resolved.operation).toBe('transition');
    expect(resolved.route).toEqual({ method: 'PATCH', path: '/posts/:id/promote' });
    expect(resolved.transition).toEqual({ field: 'tier', to: 'gold' });
    expect(resolved.origin).toEqual({ operation: 'spec', route: 'inferred', transition: 'spec' });
  });

  it('marks every field spec when operation, route and transition are all declared', () => {
    const resolved = resolveCapability(makeCap({
      name: 'promote_post',
      operation: 'transition',
      route: { method: 'POST', path: '/p/:id/up' },
      transition: { field: 'tier', to: 'gold' },
    }));
    expect(resolved.origin).toEqual({ operation: 'spec', route: 'spec', transition: 'spec' });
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

  it('resolveCapability is exported from the package root; VERB_RULES from @sysmara/core/model only', () => {
    expect(root.resolveCapability).toBe(resolveCapability);
    expect(model.VERB_RULES).toBe(VERB_RULES);
    expect('VERB_RULES' in root).toBe(false);
  });
});

describe('association routes live under the owning entity', () => {
  function entity(name: string, fields: string[] = []): EntitySpec {
    return {
      name,
      description: name,
      module: 'content',
      fields: ['id', ...fields].map((f) => ({ name: f, type: 'string', required: f === 'id' })),
    };
  }
  const entities = [entity('post'), entity('tag'), entity('post_tag', ['post_id', 'tag_id'])];

  it.each([
    // [name, entities, owner, link, path]
    ['tag_post', ['post_tag', 'post', 'tag'], 'post', 'post_tag', '/posts/:id/tag'],
    ['untag_post', ['post_tag', 'post', 'tag'], 'post', 'post_tag', '/posts/:id/untag'],
    ['tag_post', ['post', 'tag', 'post_tag'], 'post', 'post_tag', '/posts/:id/tag'],
    ['tag_post', ['post', 'post_tag'], 'post', 'post_tag', '/posts/:id/tag'],
    ['tag_posts', ['post_tag', 'post'], 'post', 'post_tag', '/posts/:id/tag'],
    ['link_tag', ['post_tag', 'post', 'tag'], 'tag', 'post_tag', '/tags/:id/link'],
  ])('%s with %j → owner %s, link %s, %s', (name, capEntities, owner, link, path) => {
    const cap = makeCap({ name, entities: capEntities });
    expect(resolveAssociation(cap, { entities })).toEqual({ owner, link });
    const resolved = resolveCapability(cap, { entities });
    expect(resolved.route.path).toBe(path);
    expect(resolved.association).toEqual({ owner, link });
  });

  it('without a name match, the owner is the entity the others refer to (invite_member)', () => {
    const members = [entity('workspace'), entity('workspace_member', ['workspace_id', 'user_id'])];
    const cap = makeCap({ name: 'invite_member', entities: ['workspace_member', 'workspace'] });
    expect(resolveAssociation(cap, { entities: members })).toEqual({ owner: 'workspace', link: 'workspace_member' });
    expect(resolveCapability(cap, { entities: members }).route.path).toBe('/workspaces/:id/invite');
  });

  it('without a name match, the owner is the first entity that refers to no other', () => {
    const cap = makeCap({ name: 'link_things', entities: ['post_tag', 'post', 'tag'] });
    expect(resolveAssociation(cap, { entities })).toEqual({ owner: 'post', link: 'post_tag' });
    expect(resolveCapability(cap, { entities }).route.path).toBe('/posts/:id/link');
  });

  it('resolves the same way with a precomputed entity index', () => {
    const members = [entity('workspace'), entity('workspace_member', ['workspace_id', 'user_id'])];
    const cap = makeCap({ name: 'invite_member', entities: ['workspace_member', 'workspace'] });
    const index = indexEntities({ entities: members });
    expect(resolveAssociation(cap, { entities: members }, index)).toEqual({ owner: 'workspace', link: 'workspace_member' });
    expect(resolveCapability(cap, { entities: members }, index)).toEqual(resolveCapability(cap, { entities: members }));
    // The index is authoritative when given: `*_id` fields are read from it, not from `specs`
    const byField = makeCap({ name: 'link_things', entities: ['membership', 'team', 'person'] });
    const withFields = { entities: [entity('membership', ['team_id', 'person_id']), entity('team'), entity('person')] };
    expect(resolveAssociation(byField, withFields)).toEqual({ owner: 'team', link: 'membership' });
    expect(resolveAssociation(byField, withFields, indexEntities({ entities: [] }))).toEqual({
      owner: 'membership',
      link: 'team',
    });
  });

  it('indexEntities keeps the first declaration of a duplicated name', () => {
    const first = entity('post', ['a_id']);
    const index = indexEntities({ entities: [first, entity('post', ['b_id'])] });
    expect(index.get('post')).toBe(first);
    expect(index.size).toBe(1);
  });

  it('detects join entities by name alone when specs are not given', () => {
    const cap = makeCap({ name: 'link_things', entities: ['post_tag', 'post', 'tag'] });
    expect(resolveAssociation(cap)).toEqual({ owner: 'post', link: 'post_tag' });
  });

  it('a single-entity association owns and links the same entity', () => {
    const cap = makeCap({ name: 'untag_post', entities: ['post_tag'] });
    expect(resolveAssociation(cap)).toEqual({ owner: 'post_tag', link: 'post_tag' });
    expect(resolveCapability(cap).route.path).toBe('/post_tags/:id/untag');
  });

  it('an explicit route still wins', () => {
    const cap = makeCap({ name: 'tag_post', entities: ['post_tag', 'post'], route: { method: 'POST', path: '/tags' } });
    expect(resolveCapability(cap, { entities }).route.path).toBe('/tags');
    expect(resolveCapability(cap, { entities }).association).toEqual({ owner: 'post', link: 'post_tag' });
  });

  it('is only resolved for associate/dissociate operations', () => {
    expect(resolveCapability(makeCap({ name: 'get_post' }), { entities }).association).toBeUndefined();
    expect(resolveCapability(makeCap({ name: 'tag_post', operation: 'update' }), { entities }).association).toBeUndefined();
  });

  it('is exported from @sysmara/core/model', () => {
    expect(model.resolveAssociation).toBe(resolveAssociation);
    expect('resolveAssociation' in root).toBe(false);
  });
});

describe('the route parameter naming the target record (idParam)', () => {
  it.each([
    ['/posts/:id', 'post', 'id'],
    ['/posts/:id/publish', 'post', 'id'],
    ['/workspaces/:workspace_id', 'workspace', 'workspace_id'],
    ['/p/:slug', 'post', 'slug'],
    ['/orgs/:org/posts/:id', 'post', 'id'],
    ['/orgs/:org_id/posts/:post_id', 'post', 'post_id'],
  ])('%s (entity %s) → %s', (path, entity, expected) => {
    expect(resolveIdParam(path, entity)).toBe(expected);
  });

  it.each([['/posts', 'post'], ['/orgs/:org/posts/:slug', 'post']])('%s (entity %s) has none', (path, entity) => {
    expect(resolveIdParam(path, entity)).toBeUndefined();
  });

  it('is resolved for inferred and explicit routes (the owner for associations)', () => {
    expect(resolveCapability(makeCap({ name: 'get_post' })).idParam).toBe('id');
    expect(resolveCapability(makeCap({ name: 'list_posts' })).idParam).toBeUndefined();
    expect(
      resolveCapability(makeCap({ name: 'tag_post', route: { method: 'POST', path: '/orgs/:org_id/posts/:post_id/tag' } })).idParam,
    ).toBe('post_id');
  });
});
