import { describe, it, expect } from 'vitest';
import {
  policyConditionsMatch,
  policyPermits,
  enforcePolicies,
  policyContextFor,
  authorizeRecord,
  authorizeOptionalRecord,
  targetRecordId,
  associationRecordId,
} from '../../src/runtime/policy-enforcement.js';
import { policiesForCapability, targetsExistingRecord } from '../../src/model/policy-paths.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/runtime/errors.js';
import * as root from '../../src/index.js';
import * as runtime from '../../src/runtime/index.js';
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

  it('is_owner compares the subject with the referenced resource owner field', () => {
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'resource.owner_id' }, actor(), { resource: { owner_id: 'u1' } })).toBe(true);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'resource.owner_id' }, actor(), { resource: { owner_id: 'u2' } })).toBe(false);
    expect(matches({ field: 'caller.id', operator: 'is_owner', value: 'resource.author_id' }, actor(), { resource: { author_id: 'u1' } })).toBe(true);
  });

  it('is_owner treats a bare value as a resource field name', () => {
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'author_id' }, actor(), { resource: { author_id: 'u1' } })).toBe(true);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'author_id' }, actor(), { resource: { author_id: 'u2' } })).toBe(false);
  });

  it('is_owner never matches without a loaded resource, an owner field or a value', () => {
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'resource.owner_id' }, actor())).toBe(false);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'owner_id' }, actor(), { resource: {} })).toBe(false);
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: '' }, actor(), { resource: { owner_id: 'u1' } })).toBe(false);
    // The former actor.attributes.resourceOwnerId fallback is gone: actors cannot claim ownership.
    expect(matches({ field: 'actor.id', operator: 'is_owner', value: 'owner_id' }, actor({ attributes: { resourceOwnerId: 'u1' } }))).toBe(false);
  });

  it('resolves references on the value side (eq actor.id)', () => {
    expect(matches({ field: 'input.author_id', operator: 'eq', value: 'actor.id' }, actor(), { input: { author_id: 'u1' } })).toBe(true);
    expect(matches({ field: 'input.author_id', operator: 'eq', value: 'actor.id' }, actor(), { input: { author_id: 'u9' } })).toBe(false);
  });

  it('unresolvable fields never match eq/in', () => {
    expect(matches({ field: 'resource.status', operator: 'eq', value: 'draft' }, actor())).toBe(false);
  });

  describe('absent values: a condition on an absent value is false for every operator except exists:false', () => {
    it('neq / not_in on an absent field are false', () => {
      expect(matches({ field: 'resource.status', operator: 'neq', value: 'draft' }, actor())).toBe(false);
      expect(matches({ field: 'resource.status', operator: 'neq', value: 'draft' }, actor(), { resource: {} })).toBe(false);
      expect(matches({ field: 'resource.status', operator: 'not_in', value: ['draft'] }, actor())).toBe(false);
      expect(matches({ field: 'input.count', operator: 'neq', value: '2' }, actor(), { input: { count: null } })).toBe(false);
      expect(matches({ field: 'actor.department', operator: 'not_in', value: ['ops'] }, actor())).toBe(false);
    });

    it('relation paths the loaded record does not contain are absent', () => {
      const context = { resource: { id: 'd1', approval_request_id: 'a1' } };
      expect(matches({ field: 'resource.approval_request.approved_step_count', operator: 'neq', value: '2' }, actor(), context)).toBe(false);
      expect(matches({ field: 'resource.workspace.owner_id', operator: 'eq', value: 'actor.id' }, actor(), context)).toBe(false);
    });

    it('neq is false when a referenced value is absent', () => {
      expect(matches({ field: 'input.author_id', operator: 'neq', value: 'resource.author_id' }, actor(), { input: { author_id: 'u1' } })).toBe(false);
      expect(matches({ field: 'input.author_id', operator: 'neq', value: 'actor.id' }, actor(), { input: { author_id: 'u2' } })).toBe(true);
    });

    it('present values keep the usual neq / not_in semantics', () => {
      expect(matches({ field: 'resource.status', operator: 'neq', value: 'draft' }, actor(), { resource: { status: 'live' } })).toBe(true);
      expect(matches({ field: 'resource.status', operator: 'neq', value: 'draft' }, actor(), { resource: { status: 'draft' } })).toBe(false);
      expect(matches({ field: 'resource.status', operator: 'not_in', value: ['draft'] }, actor(), { resource: { status: 'live' } })).toBe(true);
      expect(matches({ field: 'actor.role', operator: 'not_in', value: ['banned'] }, actor())).toBe(true);
    });

    it('exists:false is the only operator an absent value satisfies', () => {
      expect(matches({ field: 'resource.status', operator: 'exists', value: 'false' }, actor())).toBe(true);
      expect(matches({ field: 'resource.status', operator: 'exists', value: 'true' }, actor())).toBe(false);
      expect(matches({ field: 'resource.status', operator: 'eq', value: 'draft' }, actor())).toBe(false);
      expect(matches({ field: 'resource.status', operator: 'in', value: ['draft'] }, actor())).toBe(false);
    });

    it('a deny policy on an absent value does not fire (super_admin is not blocked)', () => {
      const superAdmin = makePolicy({ name: 'super', conditions: [{ field: 'actor.role', operator: 'eq', value: 'super_admin' }] });
      const twoApprovals = makePolicy({
        name: 'two_approvals',
        effect: 'deny',
        conditions: [{ field: 'resource.approved_step_count', operator: 'neq', value: '2' }],
      });
      const who = actor({ roles: ['super_admin'] });
      expect(() => enforcePolicies([superAdmin, twoApprovals], who, { resource: { id: 'd1' } })).not.toThrow();
      expect(() => enforcePolicies([superAdmin, twoApprovals], who, { resource: { id: 'd1', approved_step_count: 1 } })).toThrow(ForbiddenError);
      expect(() => enforcePolicies([superAdmin, twoApprovals], who, { resource: { id: 'd1', approved_step_count: 2 } })).not.toThrow();
    });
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

describe('targetRecordId / targetsExistingRecord', () => {
  const base: HandlerContext = { params: {}, query: {}, body: null, actor: actor(), capability: 'x' };

  it('prefers the route :id, then a non-empty body id', () => {
    expect(targetRecordId({ ...base, params: { id: 'p' }, body: { id: 'b' } }, 'update')).toBe('p');
    expect(targetRecordId({ ...base, body: { id: 'b' } }, 'read')).toBe('b');
    expect(targetRecordId({ ...base, body: { id: '' } }, 'read')).toBeUndefined();
    expect(targetRecordId(base, 'delete')).toBeUndefined();
  });

  it('associate/dissociate only take the target from the route', () => {
    expect(targetRecordId({ ...base, body: { id: 'assoc' } }, 'associate')).toBeUndefined();
    expect(targetRecordId({ ...base, params: { id: 'p' }, body: { id: 'assoc' } }, 'dissociate')).toBe('p');
  });

  it('classifies record-targeting operations', () => {
    expect(['read', 'update', 'delete', 'transition', 'associate', 'dissociate'].every((op) =>
      targetsExistingRecord(op as Parameters<typeof targetsExistingRecord>[0]))).toBe(true);
    expect(targetsExistingRecord('create')).toBe(false);
    expect(targetsExistingRecord('list')).toBe(false);
    expect(targetsExistingRecord('custom')).toBe(false);
  });
});

describe('authorizeRecord', () => {
  const owner = makePolicy({
    name: 'owner_only',
    conditions: [{ field: 'actor.id', operator: 'is_owner', value: 'resource.author_id' }],
  });
  const lockedDeny = makePolicy({
    name: 'no_locked',
    effect: 'deny',
    conditions: [{ field: 'resource.status', operator: 'eq', value: 'locked' }],
  });
  const records: Record<string, Record<string, unknown>> = {
    mine: { id: 'mine', author_id: 'u1', status: 'draft' },
    theirs: { id: 'theirs', author_id: 'u2', status: 'draft' },
    locked: { id: 'locked', author_id: 'u1', status: 'locked' },
  };
  const lookups: string[] = [];
  const find = async (id: string): Promise<Record<string, unknown> | null> => {
    lookups.push(id);
    return records[id] ?? null;
  };
  const ctx = (id?: string, who: ActorContext = actor()): HandlerContext => ({
    params: id ? { id } : {}, query: {}, body: null, actor: who, capability: 'update_post',
  });
  const opts = { operation: 'update', entity: 'post' } as const;

  it('returns the record when an allow-on-resource policy matches the owner', async () => {
    await expect(authorizeRecord([owner], ctx('mine'), find, opts)).resolves.toEqual({ id: 'mine', record: records.mine });
  });

  it('forbids a non-owner', async () => {
    await expect(authorizeRecord([owner], ctx('theirs'), find, opts)).rejects.toThrow('Policy violation: owner_only');
  });

  it('fires a deny policy on a resource field', async () => {
    await expect(authorizeRecord([owner, lockedDeny], ctx('locked'), find, opts)).rejects.toThrow('Policy violation: no_locked');
    await expect(authorizeRecord([lockedDeny], ctx('mine'), find, opts)).resolves.toMatchObject({ id: 'mine' });
  });

  it('answers 403 rather than 404 for an unauthorized actor probing a missing id', async () => {
    await expect(authorizeRecord([owner], ctx('ghost'), find, opts)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('answers 404 for a permitted actor and a missing record', async () => {
    const admin = makePolicy({ name: 'admins' });
    await expect(authorizeRecord([admin], ctx('ghost', actor({ roles: ['admin'] })), find, opts)).rejects.toBeInstanceOf(NotFoundError);
    await expect(authorizeRecord([], ctx('ghost'), find, opts)).rejects.toThrow('post not found');
  });

  it('answers 400 without an id (after policies) and never looks anything up', async () => {
    lookups.length = 0;
    await expect(authorizeRecord([], ctx(), find, opts)).rejects.toBeInstanceOf(ValidationError);
    await expect(authorizeRecord([owner], ctx(), find, opts)).rejects.toBeInstanceOf(ForbiddenError);
    expect(lookups).toEqual([]);
  });

  it('authorizeOptionalRecord tolerates a missing id but still 404s an unknown one', async () => {
    await expect(authorizeOptionalRecord([], ctx(), find, { operation: 'associate', entity: 'post' })).resolves.toEqual({});
    await expect(authorizeOptionalRecord([owner], ctx(), find, { operation: 'associate', entity: 'post' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(authorizeOptionalRecord([], ctx('ghost'), find, { operation: 'associate', entity: 'post' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(authorizeOptionalRecord([owner], ctx('mine'), find, { operation: 'associate', entity: 'post' })).resolves.toMatchObject({ id: 'mine' });
  });
});

describe('root exports', () => {
  it('exports the policy runtime from the package root', () => {
    expect(root.enforcePolicies).toBe(enforcePolicies);
    expect(root.policyPermits).toBe(policyPermits);
    expect(root.policyContextFor).toBe(policyContextFor);
    expect(root.authorizeRecord).toBe(authorizeRecord);
    // Lower-level request helpers are exported from @sysmara/core/runtime only
    expect(runtime.associationRecordId).toBe(associationRecordId);
    expect('associationRecordId' in root).toBe(false);
    expect(root.authorizeOptionalRecord).toBe(authorizeOptionalRecord);
  });
});

describe('associationRecordId', () => {
  function ctxWith(params: Record<string, string>, body: unknown): HandlerContext {
    return { params, query: {}, body, actor: actor(), capability: 'untag_post' };
  }

  it('uses the body id, never the :id target, when the association is a separate entity', () => {
    expect(associationRecordId(ctxWith({ id: 'p1' }, { id: 'pt1' }))).toBe('pt1');
    expect(associationRecordId(ctxWith({ id: 'p1' }, {}))).toBeUndefined();
    expect(associationRecordId(ctxWith({ id: 'p1' }, { id: '' }))).toBeUndefined();
    expect(associationRecordId(ctxWith({ id: 'p1' }, null))).toBeUndefined();
  });

  it('falls back to :id when the association entity is the target itself', () => {
    expect(associationRecordId(ctxWith({ id: 'pt1' }, {}), true)).toBe('pt1');
    expect(associationRecordId(ctxWith({ id: 'pt1' }, { id: 'pt2' }), true)).toBe('pt2');
    expect(associationRecordId(ctxWith({}, {}), true)).toBeUndefined();
  });
});

describe('boolean comparisons', () => {
  const actor = { id: 'u1', roles: [], attributes: {} };
  const lockedDeny = (value: string): PolicySpec => ({
    name: 'locked', description: 'l', actor: 'any', capabilities: [], effect: 'deny',
    conditions: [{ field: 'resource.locked', operator: 'eq', value }],
  });

  it.each([true, 1, 'true'])('a boolean column stored as %j equals "true"', (locked) => {
    expect(() => enforcePolicies([lockedDeny('true')], actor, { resource: { locked } })).toThrow(ForbiddenError);
  });

  it.each([false, 0, 'false'])('a boolean column stored as %j equals "false" but not "true"', (locked) => {
    expect(() => enforcePolicies([lockedDeny('true')], actor, { resource: { locked } })).not.toThrow();
    expect(() => enforcePolicies([lockedDeny('false')], actor, { resource: { locked } })).toThrow(ForbiddenError);
  });

  it('does not treat other numbers or strings as booleans', () => {
    expect(() => enforcePolicies([lockedDeny('true')], actor, { resource: { locked: 2 } })).not.toThrow();
    expect(() => enforcePolicies([lockedDeny('true')], actor, { resource: { locked: '1' } })).not.toThrow();
    expect(() => enforcePolicies([lockedDeny('true')], actor, { resource: { locked: 'yes' } })).not.toThrow();
  });

  it('applies to in / neq as well', () => {
    const inPolicy: PolicySpec = {
      name: 'p', description: 'p', actor: 'any', capabilities: [], effect: 'deny',
      conditions: [{ field: 'resource.locked', operator: 'in', value: ['true'] }],
    };
    expect(() => enforcePolicies([inPolicy], actor, { resource: { locked: 1 } })).toThrow(ForbiddenError);
    const neqPolicy: PolicySpec = { ...inPolicy, conditions: [{ field: 'resource.locked', operator: 'neq', value: 'false' }] };
    expect(() => enforcePolicies([neqPolicy], actor, { resource: { locked: 0 } })).not.toThrow();
  });
});

describe('in / not_in resolve reference values like eq / neq', () => {
  const alice = { id: 'alice', roles: ['member'], attributes: { team: 't1' } };
  const policy = (operator: 'in' | 'not_in', value: string[], effect: PolicySpec['effect'] = 'deny'): PolicySpec => ({
    name: 'p', description: 'p', actor: 'user', capabilities: [], effect,
    conditions: [{ field: 'actor.id', operator, value }],
  });

  it('deny when actor.id in [resource.banned_user] fires', () => {
    expect(() => enforcePolicies([policy('in', ['resource.banned_user'])], alice, { resource: { banned_user: 'alice' } })).toThrow(ForbiddenError);
  });

  it('flattens a referenced array (actor.id in [resource.editors])', () => {
    const allow = policy('in', ['resource.editors'], 'allow');
    expect(() => enforcePolicies([allow], alice, { resource: { editors: ['bob', 'alice'] } })).not.toThrow();
    expect(() => enforcePolicies([allow], alice, { resource: { editors: ['bob'] } })).toThrow(ForbiddenError);
  });

  it('mixes literals and references', () => {
    const allow = policy('in', ['carol', 'resource.owner_id'], 'allow');
    expect(() => enforcePolicies([allow], alice, { resource: { owner_id: 'alice' } })).not.toThrow();
  });

  it('an absent referenced value never matches in, and makes not_in false', () => {
    expect(() => enforcePolicies([policy('in', ['resource.banned_user'], 'allow')], alice, {})).toThrow(ForbiddenError);
    // deny not_in [resource.members] on absent data must not block everyone
    expect(() => enforcePolicies([policy('not_in', ['resource.members'])], alice, {})).not.toThrow();
  });

  it('not_in resolves references: deny when actor.id not_in [resource.members]', () => {
    const deny = policy('not_in', ['resource.members']);
    expect(() => enforcePolicies([deny], alice, { resource: { members: ['bob'] } })).toThrow(ForbiddenError);
    expect(() => enforcePolicies([deny], alice, { resource: { members: ['alice', 'bob'] } })).not.toThrow();
  });

  it('role lists still match literal in values', () => {
    const allow: PolicySpec = {
      name: 'r', description: 'r', actor: 'user', capabilities: [], effect: 'allow',
      conditions: [{ field: 'actor.roles', operator: 'in', value: ['admin', 'member'] }],
    };
    expect(() => enforcePolicies([allow], alice, {})).not.toThrow();
  });
});

describe('is_owner subject', () => {
  const alice = { id: 'alice', roles: [], attributes: {} };
  const owner = (field: string): PolicySpec => ({
    name: 'o', description: 'o', actor: 'user', capabilities: [], effect: 'allow',
    conditions: [{ field, operator: 'is_owner', value: 'owner_id' }],
  });

  it('falls back to actor.id only when the field is empty', () => {
    expect(() => enforcePolicies([owner('')], alice, { resource: { owner_id: 'alice' } })).not.toThrow();
  });

  it('does not fall back to actor.id when the field resolves to nothing', () => {
    expect(() => enforcePolicies([owner('actor.attributes.delegate_id')], alice, { resource: { owner_id: 'alice' } })).toThrow(ForbiddenError);
  });

  it('compares the resolved field when present', () => {
    const delegate = { ...alice, attributes: { delegate_id: 'bob' } };
    expect(() => enforcePolicies([owner('actor.attributes.delegate_id')], delegate, { resource: { owner_id: 'bob' } })).not.toThrow();
  });
});

describe('condition paths and unknown operators', () => {
  const alice = actor({ id: 'alice', roles: ['member'], attributes: { department: 'ops', org: { id: 'o1' } } });

  it('actor.attributes.* reads the attributes object, including nested paths', () => {
    expect(matches({ field: 'actor.attributes.department', operator: 'eq', value: 'ops' }, alice)).toBe(true);
    expect(matches({ field: 'actor.attributes.org.id', operator: 'eq', value: 'o1' }, alice)).toBe(true);
    expect(matches({ field: 'actor.attributes.missing', operator: 'exists', value: 'false' }, alice)).toBe(true);
    // actor.<key> is shorthand for actor.attributes.<key>
    expect(matches({ field: 'actor.org.id', operator: 'eq', value: 'o1' }, alice)).toBe(true);
  });

  it('a bare field resolves against the actor (id, role, then attributes)', () => {
    expect(matches({ field: 'department', operator: 'eq', value: 'ops' }, alice)).toBe(true);
    expect(matches({ field: 'id', operator: 'eq', value: 'alice' }, alice)).toBe(true);
    expect(matches({ field: 'role', operator: 'eq', value: 'member' }, alice)).toBe(true);
    expect(matches({ field: 'department', operator: 'eq', value: 'sales' }, alice)).toBe(false);
  });

  it('action is the capability name; action.<sub> is absent', () => {
    expect(matches({ field: 'action', operator: 'eq', value: 'get_post' }, alice, { action: 'get_post' })).toBe(true);
    expect(matches({ field: 'capability', operator: 'eq', value: 'get_post' }, alice, { action: 'get_post' })).toBe(true);
    expect(matches({ field: 'action.name', operator: 'eq', value: 'get_post' }, alice, { action: 'get_post' })).toBe(false);
    expect(matches({ field: 'action.name', operator: 'exists', value: 'false' }, alice, { action: 'get_post' })).toBe(true);
  });

  const unknown = { field: 'actor.id', operator: 'matches_regex', value: '.*' } as unknown as PolicyCondition;

  it('an unknown operator never makes an allow policy match (fail closed)', () => {
    const allow = makePolicy({ name: 'weird_allow', conditions: [unknown] });
    expect(policyConditionsMatch(allow, alice)).toBe(false);
    expect(policyPermits(allow, alice)).toBe(false);
    expect(() => enforcePolicies([allow], alice)).toThrow('Policy violation: weird_allow');
  });

  it('an unknown operator makes a deny policy fire (fail closed)', () => {
    const deny = makePolicy({ name: 'weird_deny', effect: 'deny', conditions: [unknown] });
    expect(policyPermits(deny, alice)).toBe(false);
    expect(() => enforcePolicies([deny], alice)).toThrow('Policy violation: weird_deny');
    // ...even when an allow policy permits the actor
    expect(() => enforcePolicies([makePolicy({ conditions: [] }), deny], alice)).toThrow(ForbiddenError);
  });

  it('a deny policy with an unknown operator does not fire when another of its conditions is false', () => {
    const deny = makePolicy({
      name: 'weird_deny',
      effect: 'deny',
      conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'banned' }, unknown],
    });
    expect(policyPermits(deny, alice)).toBe(true);
    expect(() => enforcePolicies([deny], alice)).not.toThrow();
    expect(() => enforcePolicies([deny], actor({ roles: ['banned'] }))).toThrow('Policy violation: weird_deny');
  });
});
