/**
 * @module runtime/policy-enforcement
 * Runtime evaluation of capability policies — the single implementation used
 * by `sysmara start` (auto-wired handlers) and by implement-mode scaffolded
 * handlers in generated apps, so the same specs always authorize the same way
 * regardless of how the server is launched.
 *
 * Semantics:
 * - A policy *matches* when all of its conditions hold (no conditions → matches).
 * - A matching `deny` policy forbids the request (deny wins).
 * - If the capability lists at least one `allow` policy, at least one of them
 *   must match.
 * - A capability without policies is open.
 * - Unknown policy names and unknown operators fail closed.
 *
 * Condition fields are dotted paths. `actor.*` / `caller.*` / `user.*` refer
 * to the actor (`id`, `role`/`roles` → the role list, anything else →
 * `actor.attributes`); `input.*`, `params.*`, `query.*`, `request.*` and
 * `resource.*` refer to the {@link PolicyEvaluationContext}; `action` is the
 * capability name. A bare field (e.g. `role`) is resolved against the actor.
 * String values that start with one of these prefixes are references and are
 * resolved the same way (e.g. `value: actor.id`).
 */

import type { ActorContext, CapabilitySpec, HandlerContext, PolicyCondition, PolicySpec, SystemSpecs } from '../types/index.js';
import { ForbiddenError } from './errors.js';

/** Request-scoped data that policy conditions may reference. */
export interface PolicyEvaluationContext {
  /** The capability being invoked (`action` in conditions). */
  action?: string;
  /** The request body (`input.*`). */
  input?: Record<string, unknown>;
  /** Route parameters (`params.*`). */
  params?: Record<string, string>;
  /** Query string parameters (`query.*`). */
  query?: Record<string, string>;
  /** The HTTP request (`request.method`, `request.path`). */
  request?: { method: string; path: string };
  /** The target record, when the caller has loaded it (`resource.*`). */
  resource?: Record<string, unknown>;
}

const ACTOR_ROOTS = new Set(['actor', 'caller', 'user']);
const CONTEXT_ROOTS = new Set(['input', 'params', 'query', 'request', 'resource']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Walks a dotted path through nested records. */
function getPath(source: unknown, segments: readonly string[]): unknown {
  let current: unknown = source;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function resolveActorPath(actor: ActorContext, segments: readonly string[]): unknown {
  const [head, ...rest] = segments;
  if (head === undefined) return actor.id;
  if (head === 'id' && rest.length === 0) return actor.id;
  if ((head === 'role' || head === 'roles') && rest.length === 0) return actor.roles;
  if (head === 'attributes') return getPath(actor.attributes, rest);
  return getPath(actor.attributes, segments);
}

/** Resolves a condition field path to a value (string, string[] for roles, or undefined). */
function resolveField(path: string, actor: ActorContext, context: PolicyEvaluationContext): unknown {
  const segments = path.split('.');
  const [root, ...rest] = segments;
  if (root === undefined) return undefined;
  if (ACTOR_ROOTS.has(root)) return resolveActorPath(actor, rest);
  if (root === 'action' || root === 'capability') return rest.length === 0 ? context.action : undefined;
  if (CONTEXT_ROOTS.has(root)) {
    const source: unknown = context[root as keyof PolicyEvaluationContext];
    return getPath(source, rest);
  }
  // Bare field (e.g. `role`, `id`, `department`) → actor
  return resolveActorPath(actor, segments);
}

/** Whether a condition value is a reference to another field rather than a literal. */
function isReference(value: string): boolean {
  const root = value.split('.')[0] ?? '';
  return value.includes('.') && (ACTOR_ROOTS.has(root) || CONTEXT_ROOTS.has(root));
}

function resolveValue(value: string, actor: ActorContext, context: PolicyEvaluationContext): unknown {
  return isReference(value) ? resolveField(value, actor, context) : value;
}

function asList(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/** Equality between a resolved field (scalar or role list) and a resolved value. */
function equals(left: unknown, right: unknown): boolean {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  if (Array.isArray(left)) return isScalar(right) && left.map(String).includes(String(right));
  return isScalar(left) && isScalar(right) && String(left) === String(right);
}

function inList(left: unknown, values: readonly string[]): boolean {
  if (Array.isArray(left)) return left.some((item) => values.includes(String(item)));
  return isScalar(left) && values.includes(String(left));
}

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
}

/** Evaluates a single condition. Unknown operators never match (fail closed for allow). */
function conditionHolds(condition: PolicyCondition, actor: ActorContext, context: PolicyEvaluationContext): boolean {
  const left = resolveField(condition.field, actor, context);
  switch (condition.operator) {
    case 'eq':
      return asList(condition.value).some((v) => equals(left, resolveValue(v, actor, context)));
    case 'neq':
      return !asList(condition.value).some((v) => equals(left, resolveValue(v, actor, context)));
    case 'in':
      return inList(left, asList(condition.value));
    case 'not_in':
      return !inList(left, asList(condition.value));
    case 'exists': {
      const expected = asList(condition.value)[0] !== 'false';
      return isPresent(left) === expected;
    }
    case 'has_role': {
      const roles = asList(condition.value);
      return actor.roles.some((role) => roles.includes(role));
    }
    case 'is_owner': {
      const reference = asList(condition.value)[0] ?? '';
      const referenced = isReference(reference) ? resolveField(reference, actor, context) : undefined;
      const owner = referenced ?? actor.attributes.resourceOwnerId;
      const subject = left ?? actor.id;
      return equals(subject, owner);
    }
    default:
      return false;
  }
}

/**
 * Whether every condition of a policy holds for the actor in the given context.
 *
 * @param policy - The policy to evaluate.
 * @param actor - The requesting actor.
 * @param context - Request-scoped data conditions may reference.
 * @returns `true` when all conditions hold (or the policy has none).
 */
export function policyConditionsMatch(
  policy: PolicySpec,
  actor: ActorContext,
  context: PolicyEvaluationContext = {},
): boolean {
  return policy.conditions.every((condition) => conditionHolds(condition, actor, context));
}

/**
 * Whether a single policy lets the request through on its own:
 * an `allow` policy permits when it matches, a `deny` policy permits unless it matches.
 */
export function policyPermits(
  policy: PolicySpec,
  actor: ActorContext,
  context: PolicyEvaluationContext = {},
): boolean {
  const matches = policyConditionsMatch(policy, actor, context);
  return policy.effect === 'allow' ? matches : !matches;
}

/**
 * Enforces a capability's policies: any matching `deny` policy forbids, and
 * when `allow` policies are present at least one must match.
 *
 * @param policies - The capability's policies, in declaration order.
 * @param actor - The requesting actor.
 * @param context - Request-scoped data conditions may reference.
 * @throws ForbiddenError (HTTP 403) when the request is not permitted.
 */
export function enforcePolicies(
  policies: readonly PolicySpec[],
  actor: ActorContext,
  context: PolicyEvaluationContext = {},
): void {
  const allows: PolicySpec[] = [];
  for (const policy of policies) {
    if (policy.effect === 'deny') {
      if (policyConditionsMatch(policy, actor, context)) {
        throw new ForbiddenError(`Policy violation: ${policy.name}`);
      }
    } else {
      allows.push(policy);
    }
  }
  if (allows.length === 0) return;
  if (allows.some((policy) => policyConditionsMatch(policy, actor, context))) return;

  const [only] = allows;
  throw new ForbiddenError(
    allows.length === 1 && only
      ? `Policy violation: ${only.name}`
      : `Policy violation: none of ${allows.map((p) => p.name).join(', ')} permits this actor`,
  );
}

/**
 * Resolves the policies a capability lists, in order. Undefined policy names
 * become a deny-all policy of that name, so a dangling reference fails closed.
 */
export function policiesForCapability(
  cap: Pick<CapabilitySpec, 'name' | 'policies'>,
  specs: Pick<SystemSpecs, 'policies'>,
): PolicySpec[] {
  const byName = new Map(specs.policies.map((p) => [p.name, p]));
  return cap.policies.map(
    (name) =>
      byName.get(name) ?? {
        name,
        description: `Undefined policy "${name}" (fails closed)`,
        actor: 'any',
        capabilities: [cap.name],
        conditions: [],
        effect: 'deny',
      },
  );
}

/** Builds the policy evaluation context for a handler invocation. */
export function policyContextFor(ctx: HandlerContext): PolicyEvaluationContext {
  const context: PolicyEvaluationContext = {
    action: ctx.capability,
    input: isRecord(ctx.body) ? ctx.body : {},
    params: ctx.params,
    query: ctx.query,
  };
  if (ctx.request) context.request = ctx.request;
  return context;
}
