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
 * resolved the same way (e.g. `value: actor.id`) — for every operator that
 * compares values (`eq`, `neq`, `in`, `not_in`); a reference resolving to an
 * array is flattened into the `in` / `not_in` list.
 *
 * `is_owner` compares the subject (`field`, normally `actor.id`; the actor id
 * only when `field` is empty) with the owner field of the target record named by `value`: `resource.author_id`, or
 * the bare field name `author_id` (shorthand for `resource.author_id`). It
 * never matches when the record (or its owner field) is unavailable.
 *
 * Resource conditions: capabilities that act on an existing record
 * (read/update/delete/transition/associate/dissociate) load that record
 * *before* policies are evaluated — see {@link authorizeRecord} — so
 * `resource.*` conditions see real data. Policies are always evaluated before
 * existence is reported: an actor who is not permitted gets 403 whether or not
 * the record exists (a missing record has no fields, so `resource.*` allow
 * conditions cannot match), and only permitted actors learn about a missing
 * record (404). Custom capabilities are not auto-served (501 NOT_IMPLEMENTED
 * until their handler is written). For create/list capabilities there is no record and
 * `resource.*` resolves to nothing. Only the primary entity's own row is
 * loaded: relation paths such as `resource.workspace.owner_id` resolve to
 * nothing as well. Diagnostic AX702 flags both cases.
 *
 * Absent values: a path that resolves to nothing (`undefined`/`null`) makes a
 * condition false for every operator except `exists: false` — including
 * `neq` and `not_in` (and a referenced `not_in` value that is absent). An
 * absent referenced `in` value simply never matches. So allow conditions on absent data never match (fail
 * closed) and deny conditions on absent data never fire (a deny cannot block
 * everyone just because its data was not loaded).
 */

import type {
  ActorContext,
  CapabilityOperation,
  CapabilitySpec,
  HandlerContext,
  PolicyCondition,
  PolicySpec,
  SystemSpecs,
} from '../types/index.js';
import { ForbiddenError, NotFoundError, ValidationError } from './errors.js';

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
    if (isReference(value)) add(value);
    else if (condition.operator === 'is_owner' && value !== '') add(`resource.${value}`);
  }
  return paths;
}

function resolveValue(value: string, actor: ActorContext, context: PolicyEvaluationContext): unknown {
  return isReference(value) ? resolveField(value, actor, context) : value;
}

function asList(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

/**
 * Resolves the values of an `in` / `not_in` condition: literals as-is,
 * references to their values, with referenced arrays flattened
 * (`actor.id in [resource.editors]`). Absent references stay `undefined`.
 */
function resolveList(value: string | string[], actor: ActorContext, context: PolicyEvaluationContext): unknown[] {
  return asList(value).flatMap((item) => {
    const resolved = resolveValue(item, actor, context);
    return Array.isArray(resolved) ? (resolved as unknown[]) : [resolved];
  });
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/**
 * The truth value of a value that represents a boolean: `true`/`false`, the
 * numbers `1`/`0` (how SQLite and MySQL store booleans) and the strings
 * `'true'`/`'false'` (how policy values spell them); `undefined` otherwise.
 */
function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 'true') return true;
  if (value === 0 || value === 'false') return false;
  return undefined;
}

/** Scalar equality: by string form, and booleans by truth value (`true` ≡ `1` ≡ `'true'`). */
function scalarEquals(left: string | number | boolean, right: string | number | boolean): boolean {
  if (String(left) === String(right)) return true;
  const truth = asBoolean(left);
  return truth !== undefined && truth === asBoolean(right);
}

/** Equality between a resolved field (scalar or role list) and a resolved value. */
function equals(left: unknown, right: unknown): boolean {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  if (!isScalar(right)) return false;
  if (Array.isArray(left)) return left.some((item) => isScalar(item) && scalarEquals(item, right));
  return isScalar(left) && scalarEquals(left, right);
}

function inList(left: unknown, values: readonly unknown[]): boolean {
  return values.some((value) => equals(left, value));
}

/**
 * Whether a resolved value is absent: the path resolved to nothing
 * (`undefined`) or to `null`. Absent values satisfy no condition except
 * `exists: false`.
 */
function isAbsent(value: unknown): value is undefined | null {
  return value === undefined || value === null;
}

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
}

/**
 * Evaluates a single condition. Unknown operators never match (fail closed for allow).
 *
 * Absent values (see {@link isAbsent}) — on the field side, or a referenced
 * value on the value side — make the condition false for every operator
 * except `exists: false`. In particular `neq` / `not_in` against something
 * that is not there are false, so a `deny` policy never fires just because
 * the data it inspects was not loaded.
 */
function conditionHolds(condition: PolicyCondition, actor: ActorContext, context: PolicyEvaluationContext): boolean {
  const left = resolveField(condition.field, actor, context);
  switch (condition.operator) {
    case 'eq':
      return asList(condition.value).some((v) => equals(left, resolveValue(v, actor, context)));
    case 'neq': {
      if (isAbsent(left)) return false;
      const rights = asList(condition.value).map((v) => resolveValue(v, actor, context));
      return rights.every((right) => !isAbsent(right) && !equals(left, right));
    }
    case 'in': {
      if (isAbsent(left)) return false;
      // An absent referenced value contributes nothing (it can never match).
      return inList(left, resolveList(condition.value, actor, context).filter((v) => !isAbsent(v)));
    }
    case 'not_in': {
      if (isAbsent(left)) return false;
      const values = resolveList(condition.value, actor, context);
      // As with neq: not_in against something that is not there is false.
      if (values.some(isAbsent)) return false;
      return !inList(left, values);
    }
    case 'exists': {
      const expected = asList(condition.value)[0] !== 'false';
      return isPresent(left) === expected;
    }
    case 'has_role': {
      const roles = asList(condition.value);
      return actor.roles.some((role) => roles.includes(role));
    }
    case 'is_owner': {
      const ownerField = asList(condition.value)[0] ?? '';
      if (ownerField === '') return false;
      // `resource.owner_id` (or any reference) as-is; a bare `owner_id` means `resource.owner_id`.
      const owner = resolveField(isReference(ownerField) ? ownerField : `resource.${ownerField}`, actor, context);
      // The subject is the field (normally actor.id); only an omitted/empty field means the actor.
      const subject = condition.field.trim() === '' ? actor.id : left;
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
 * The id of the record a capability targets: the route's id parameter
 * (`idParam`, `:id` by default — see `resolveIdParam` in
 * model/capability-semantics), then a non-empty string `id` in the body. For
 * `associate` / `dissociate` only the route parameter identifies the target
 * (a body `id` names the association).
 */
export function targetRecordId(ctx: HandlerContext, operation: CapabilityOperation, idParam = 'id'): string | undefined {
  const fromParams = ctx.params[idParam];
  if (fromParams !== undefined && fromParams !== '') return fromParams;
  if (operation === 'associate' || operation === 'dissociate') return undefined;
  const body = ctx.body;
  if (isRecord(body) && typeof body.id === 'string' && body.id !== '') return body.id;
  return undefined;
}

/**
 * The id of the association record a `dissociate` capability removes: a
 * non-empty string `id` in the body. The route `:id` names the owning target
 * record (see {@link targetRecordId}), so it is used only when the association
 * entity *is* the target entity (a single-entity capability).
 *
 * Shared by the auto-wired handlers and generated handlers so both delete the
 * same row.
 *
 * @param ctx - The handler context.
 * @param associationIsTarget - Whether the association entity is the capability's target entity.
 * @param idParam - The route parameter naming the target record (default `id`).
 * @returns The association record id, or `undefined` when none is given.
 */
export function associationRecordId(
  ctx: Pick<HandlerContext, 'body' | 'params'>,
  associationIsTarget = false,
  idParam = 'id',
): string | undefined {
  const body = ctx.body;
  if (isRecord(body) && typeof body.id === 'string' && body.id !== '') return body.id;
  if (!associationIsTarget) return undefined;
  const fromParams = ctx.params[idParam];
  return fromParams !== undefined && fromParams !== '' ? fromParams : undefined;
}

/** Options for {@link authorizeRecord} / {@link authorizeOptionalRecord}. */
export interface AuthorizeRecordOptions {
  /** The capability operation (decides where the id comes from). */
  operation: CapabilityOperation;
  /** Entity label used in the 404 message (`<entity> not found`). */
  entity: string;
  /** The route parameter naming the target record (default `id`). */
  idParam?: string;
}

async function loadAndEnforce<T extends object>(
  policies: readonly PolicySpec[],
  ctx: HandlerContext,
  find: (id: string) => Promise<T | null>,
  options: AuthorizeRecordOptions,
): Promise<{ id?: string; record?: T }> {
  const id = targetRecordId(ctx, options.operation, options.idParam);
  const record = id === undefined ? null : await find(id);
  const context = policyContextFor(ctx);
  if (record !== null && isRecord(record)) context.resource = record;
  // Policies first: unauthorized actors get 403 whether or not the record exists.
  enforcePolicies(policies, ctx.actor, context);
  if (id === undefined) return {};
  if (record === null) throw new NotFoundError(`${options.entity} not found`);
  return { id, record };
}

/**
 * Loads the record a capability targets, enforces the capability's policies
 * with that record as `resource`, and returns it.
 *
 * Order: load → enforce policies (403) → missing id (400) → missing record (404).
 * Evaluating policies before reporting a missing id or record means an
 * unauthorized actor cannot probe which ids exist (unless a `deny` policy
 * that depends on the record's own data fires, which by design reveals that
 * the record exists to the denied actor).
 *
 * @param policies - The capability's policies (see {@link policiesForCapability}).
 * @param ctx - The handler context.
 * @param find - Loads a record by id (e.g. `(id) => repo.findById(id)`).
 * @param options - Operation and entity label.
 * @returns The target id and the loaded record.
 * @throws ForbiddenError (403), ValidationError (400) when no id is given, NotFoundError (404).
 */
export async function authorizeRecord<T extends object>(
  policies: readonly PolicySpec[],
  ctx: HandlerContext,
  find: (id: string) => Promise<T | null>,
  options: AuthorizeRecordOptions,
): Promise<{ id: string; record: T }> {
  const { id, record } = await loadAndEnforce(policies, ctx, find, options);
  if (id === undefined || record === undefined) {
    throw new ValidationError('Missing required field: id', { field: 'id' });
  }
  return { id, record };
}

/**
 * Like {@link authorizeRecord}, but a request without a target id is allowed
 * (policies are then evaluated without a `resource`). Used by
 * associate/dissociate capabilities, whose custom routes may lack `:id`.
 * A given id that matches no record is still a 404.
 */
export async function authorizeOptionalRecord<T extends object>(
  policies: readonly PolicySpec[],
  ctx: HandlerContext,
  find: (id: string) => Promise<T | null>,
  options: AuthorizeRecordOptions,
): Promise<{ id?: string; record?: T }> {
  return loadAndEnforce(policies, ctx, find, options);
}
