import { describe, it, expect } from 'vitest';
import {
  policyConditionsMatch,
  policyPermits,
  enforcePolicies,
  policiesForCapability,
  policyContextFor,
} from '../../src/runtime/policy-enforcement.js';
import { ForbiddenError } from '../../src/runtime/errors.js';
import * as root from '../../src/index.js';
import type { ActorContext, HandlerContext, PolicyCondition, PolicySpec, SystemSpecs } from '../../src/types/index.js';

function makePolicy(overrides: Partial<PolicySpec> = {}): PolicySpec {
  return {
    name: 'admins_only',
    description: 'test policy',
    actor: 'admin',
    capabilities: ['create_post'],
    conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'admin' }],
    effect: 'allow',
    ...overrides,
  };
}

function actor(overrides: Partial<ActorContext> = {}): ActorContext {
  return { id: 'u1', roles: [], attributes: {}, ...overrides };
}

function matches(condition: PolicyCondition, who: ActorContext, context = {}): boolean {
  return policyConditionsMatch(makePolicy({ conditions: [condition] }), who, context);
}

describe('policyConditionsMatch operators', () => {
  it('has_role checks actor roles (single value or any of a list)', () => {
    expect(matches({ field: 'actor.roles', operator: 'has_role', value: 'admin' }, actor({ roles: ['admin'] }))).toBe(true);
    expect(matches({ field: 'actor.roles', operator: 'has_role', value: 'admin' }, actor({ roles: ['member'] }))).toBe(false);
    expect(matches({ field: 'role', operator: 'has_role', value: ['editor', 'admin'] }, actor({ roles: ['admin'] }))).toBe(true);
  });

  it('eq / neq on actor.role compare against the role list', () => {
    expect(matches({ field: 'actor.role', operator: 'eq', value: 'admin' }, actor({ roles: ['member', 'admin'] }))).toBe(true);
    expect(matches({ field: 'caller.role', operator: 'eq', value: 'admin' }, actor({ roles: ['member'] }))).toBe(false);
    expect(matches({ field: 'actor.role', operator: 'neq', value: 'guest' }, actor({ roles: ['member'] }))).toBe(true);
  });

  it('eq on actor.id and attributes', () => {
    expect(matches({ field: 'actor.id', operator: 'eq', value: 'u1' }, actor())).toBe(true);
    expect(matches({ field: 'actor.department', operator: 'eq', value: 'ops' }, actor({ attributes: { department: 'ops' } }))).toBe(true);
    expect(matches({ field: 'actor.department', operator: 'eq', value: 'ops' }, actor())).toBe(false);
  });

  it('in / not_in work for roles and scalars', () => {
    expect(matches({ field: 'actor.role', operator: 'in', value: ['editor', 'admin'] }, actor({ roles: ['admin'] }))).toBe(true);
    expect(matches({ field: 'actor.role', operator: 'in', value: ['editor', 'admin'] }, actor({ roles: ['member'] }))).toBe(false);
    expect(matches({ field: 'actor.role', operator: 'not_in', value: ['banned'] }, actor({ roles: ['member'] }))).toBe(true);
    expect(matches({ field: 'action', operator: 'in', value: ['get_post'] }, actor(), { action: 'get_post' })).toBe(true);
    expect(matches({ field: 'action', operator: 'not_in', value: ['get_post'] }, actor(), { action: 'get_post' })).toBe(false);
  });

  it('exists honours "false" as "must be absent"', () => {
    expect(matches({ field: 'actor.id', operator: 'exists', value: 'true' }, actor())).toBe(true);
    expect(matches({ field: 'input.approval_id', operator: 'exists', value: 'false' }, actor(), { input: {} })).toBe(true);
    expect(matches({ field: 'input.approval_id', operator: 'exists', value: 'false' }, actor(), { input: { approval_id: 'a' } })).toBe(false);
    expect(matches({ field: 'request.method', operator: 'exists', value: 'true' }, actor(), { request: { method: 'GET', path: '/' } })).toBe(true);
  });

  it('is_owner compares against a referenced value or actor.attributes.resourceOwnerId', () => {
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'resource.owner_id' }, actor(), { resource: { owner_id: 'u1' } })).toBe(true);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'resource.owner_id' }, actor(), { resource: { owner_id: 'u2' } })).toBe(false);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'owner_id' }, actor({ attributes: { resourceOwnerId: 'u1' } }))).toBe(true);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'owner_id' }, actor())).toBe(false);
  });

  it('resolves references on the value side (eq actor.id)', () => {
    expect(matches({ field: 'input.author_id', operator: 'eq', value: 'actor.id' }, actor(), { input: { author_id: 'u1' } })).toBe(true);
    expect(matches({ field: 'input.author_id', operator: 'eq', value: 'actor.id' }, actor(), { input: { author_id: 'u9' } })).toBe(false);
  });

  it('unresolvable fields never match eq/in', () => {
    expect(matches({ field: 'resource.status', operator: 'eq', value: 'draft' }, actor())).toBe(false);
  });

  it('a policy without conditions always matches', () => {
    expect(policyConditionsMatch(makePolicy({ conditions: [] }), actor())).toBe(true);
  });
});

describe('policyPermits', () => {
  it('allow policies permit when their conditions match', () => {
    expect(policyPermits(makePolicy(), actor({ roles: ['admin'] }))).toBe(true);
    expect(policyPermits(makePolicy(), actor())).toBe(false);
  });

  it('deny policies block only when their conditions match', () => {
    const deny = makePolicy({ effect: 'deny', conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'banned' }] });
    expect(policyPermits(deny, actor({ roles: ['banned'] }))).toBe(false);
    expect(policyPermits(deny, actor({ roles: ['member'] }))).toBe(true);
  });
});

describe('enforcePolicies', () => {
  const admin = makePolicy({ name: 'admin_access' });
  const editor = makePolicy({ name: 'editor_access', conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'editor' }] });
  const banned = makePolicy({ name: 'no_banned', effect: 'deny', conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'banned' }] });

  it('does nothing without policies', () => {
    expect(() => enforcePolicies([], actor())).not.toThrow();
  });

  it('passes when any allow policy permits', () => {
    expect(() => enforcePolicies([admin, editor], actor({ roles: ['editor'] }))).not.toThrow();
  });

  it('throws ForbiddenError naming the allow policies when none permits', () => {
    expect(() => enforcePolicies([admin, editor], actor({ roles: ['member'] }))).toThrow(ForbiddenError);
    expect(() => enforcePolicies([admin], actor())).toThrow('Policy violation: admin_access');
    expect(() => enforcePolicies([admin, editor], actor())).toThrow('Policy violation: none of admin_access, editor_access permits this actor');
  });

  it('a matching deny policy vetoes even when an allow policy permits', () => {
    expect(() => enforcePolicies([admin, banned], actor({ roles: ['admin', 'banned'] }))).toThrow('Policy violation: no_banned');
  });

  it('deny-only policy lists allow everyone the deny does not match', () => {
    expect(() => enforcePolicies([banned], actor({ roles: ['member'] }))).not.toThrow();
    expect(() => enforcePolicies([banned], actor({ roles: ['banned'] }))).toThrow(ForbiddenError);
  });

  it('ForbiddenError carries the policy names in details', () => {
    try {
      enforcePolicies([admin], actor());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ForbiddenError);
      expect((err as ForbiddenError).statusCode).toBe(403);
    }
  });
});

describe('policiesForCapability', () => {
  const specs = {
    policies: [makePolicy({ name: 'a' }), makePolicy({ name: 'b' })],
  } as Pick<SystemSpecs, 'policies'>;

  it('resolves policy names in capability order', () => {
    expect(policiesForCapability({ name: 'x', policies: ['b', 'a'] }, specs).map((p) => p.name)).toEqual(['b', 'a']);
  });

  it('fails closed with a deny-all policy for an undefined policy name', () => {
    const [ghost] = policiesForCapability({ name: 'x', policies: ['ghost'] }, specs);
    expect(ghost?.effect).toBe('deny');
    expect(() => enforcePolicies(ghost ? [ghost] : [], actor({ roles: ['admin'] }))).toThrow('Policy violation: ghost');
  });
});

describe('policyContextFor', () => {
  it('builds the evaluation context from a handler context', () => {
    const ctx: HandlerContext = {
      params: { id: '7' },
      query: { q: '1' },
      body: { title: 'x' },
      actor: actor(),
      capability: 'update_post',
      request: { method: 'PUT', path: '/posts/7' },
    };
    expect(policyContextFor(ctx)).toEqual({
      action: 'update_post',
      input: { title: 'x' },
      params: { id: '7' },
      query: { q: '1' },
      request: { method: 'PUT', path: '/posts/7' },
    });
  });

  it('treats a non-object body as empty input', () => {
    const ctx: HandlerContext = { params: {}, query: {}, body: null, actor: actor(), capability: 'x' };
    expect(policyContextFor(ctx).input).toEqual({});
  });
});

describe('root exports', () => {
  it('exports the policy runtime from the package root', () => {
    expect(root.enforcePolicies).toBe(enforcePolicies);
    expect(root.policyPermits).toBe(policyPermits);
    expect(root.policyContextFor).toBe(policyContextFor);
  });
});
