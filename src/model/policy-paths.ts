/**
 * @module model/policy-paths
 * Pure, spec-level facts about policies: which policies a capability is
 * enforced with, which condition values are references, which `resource.*`
 * paths a condition reads, and which operations target an existing record.
 *
 * Used by diagnostics (AX702), by `buildWiring` and by the request-time
 * evaluator in `runtime/policy-enforcement` — so all of them agree on what a
 * policy refers to.
 */

import type { CapabilityOperation, CapabilitySpec, PolicyCondition, PolicySpec, SystemSpecs } from '../types/index.js';

/** Condition roots that refer to the actor (`actor.id`, `caller.roles`, `user.department`). */
export const ACTOR_ROOTS: ReadonlySet<string> = new Set(['actor', 'caller', 'user']);

/** Condition roots that refer to request-scoped data (see `PolicyEvaluationContext` in the runtime). */
export const CONTEXT_ROOTS: ReadonlySet<string> = new Set(['input', 'params', 'query', 'request', 'resource']);

/**
 * Whether a condition value is a reference to another field (`actor.id`,
 * `resource.author_id`) rather than a literal.
 *
 * @param value - The condition value.
 * @returns `true` for a dotted path under an actor or context root.
 */
export function isPolicyReference(value: string): boolean {
  const root = value.split('.')[0] ?? '';
  return value.includes('.') && (ACTOR_ROOTS.has(root) || CONTEXT_ROOTS.has(root));
}

function asList(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

/**
 * The `resource.*` paths a condition reads: its field, any reference values,
 * and the owner field of `is_owner` (a bare value `author_id` means
 * `resource.author_id`). Used by diagnostic AX702 to spot conditions that can
 * never see data.
 *
 * @param condition - The policy condition.
 * @returns The `resource.*` paths, in field-then-value order, without duplicates.
 */
export function conditionResourcePaths(condition: PolicyCondition): string[] {
  const paths: string[] = [];
  const add = (path: string): void => {
    if ((path === 'resource' || path.startsWith('resource.')) && !paths.includes(path)) paths.push(path);
  };
  add(condition.field);
  for (const value of asList(condition.value)) {
    if (isPolicyReference(value)) add(value);
    else if (condition.operator === 'is_owner' && value !== '') add(`resource.${value}`);
  }
  return paths;
}

/** Operations that act on one existing record of the capability's primary entity (for associations: the owning entity). */
const RECORD_OPERATIONS: ReadonlySet<CapabilityOperation> = new Set<CapabilityOperation>([
  'read',
  'update',
  'delete',
  'transition',
  'associate',
  'dissociate',
]);

/** Whether a capability operation targets an existing record (whose data `resource.*` conditions see). */
export function targetsExistingRecord(operation: CapabilityOperation): boolean {
  return RECORD_OPERATIONS.has(operation);
}

/**
 * The policy a dangling policy reference resolves to: a condition-less `deny`
 * policy of that name, so the capability fails closed (HTTP 403).
 *
 * @param name - The undefined policy name.
 * @param capability - The capability that references it.
 * @returns A deny-all policy spec.
 */
export function undeclaredPolicy(name: string, capability?: string): PolicySpec {
  return {
    name,
    description: `Undefined policy "${name}" (fails closed)`,
    actor: 'any',
    capabilities: capability === undefined ? [] : [capability],
    conditions: [],
    effect: 'deny',
  };
}

/**
 * Resolves the policies a capability lists, in order. Undefined policy names
 * become a deny-all policy of that name ({@link undeclaredPolicy}), so a
 * dangling reference fails closed.
 *
 * @param cap - The capability (its name and policy list).
 * @param specs - The specs holding the policy definitions.
 * @param byName - Optional precomputed name → policy index (avoids rebuilding it per capability).
 * @returns The capability's policies, in declaration order.
 */
export function policiesForCapability(
  cap: Pick<CapabilitySpec, 'name' | 'policies'>,
  specs: Pick<SystemSpecs, 'policies'>,
  byName: ReadonlyMap<string, PolicySpec> = new Map(specs.policies.map((p) => [p.name, p])),
): PolicySpec[] {
  return cap.policies.map((name) => byName.get(name) ?? undeclaredPolicy(name, cap.name));
}
