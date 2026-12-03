/**
 * @module runtime/auto-handlers
 * Generic, spec-driven capability handlers used by `sysmara start`: policy
 * enforcement (shared with scaffolded handlers via policy-enforcement.ts)
 * followed by the CRUD/transition/association operation resolved by
 * model/capability-semantics.ts.
 */

import type { IncomingMessage } from 'node:http';
import type { HandlerContext, CapabilitySpec, SystemSpecs, ActorContext } from '../types/index.js';
import type { SysmaraORM } from '../database/adapters/sysmara-orm/orm.js';
import { DEFAULT_TRANSITION_FIELD } from '../model/capability-semantics.js';
import { buildWiring, capabilityWiring } from '../model/wiring.js';
import type { CapabilityWiring, WiredRoute } from '../model/wiring.js';
import { NotFoundError, NotImplementedError, ValidationError } from './errors.js';
import { normalizeOrderDirection } from '../database/adapters/sysmara-orm/query-builder.js';
import type { OrderDirection } from '../database/adapters/sysmara-orm/query-builder.js';
import {
  associationRecordId,
  authorizeOptionalRecord,
  authorizeRecord,
  enforcePolicies,
  policyContextFor,
} from './policy-enforcement.js';
import { checkInvariants } from './invariants.js';
import type { InvariantRegistry } from './invariants.js';
import type { SysmaraServer } from './server.js';
import { requiredInputNames } from '../model/capability-plans.js';
import type { AssociationWritePlan, CapabilityInputs, ListQueryPlan, WritePlan } from '../model/capability-plans.js';

/** First value of a request header (repeated headers arrive as arrays). */
function headerValue(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Extracts the actor identity from HTTP headers — the default actor extractor
 * of `sysmara start` and of the generated `server.ts`.
 *
 * Reads `X-Actor-Id` (absent or empty → `anonymous`) and the comma-separated
 * `X-Actor-Roles` (entries trimmed, empty entries dropped). Attributes are
 * empty. This trusts the client: put an authenticating proxy in front of it
 * or pass your own `actorExtractor` to SysmaraServer in production.
 *
 * @param req - The incoming HTTP request.
 * @returns The actor context.
 */
export function headerActorExtractor(req: IncomingMessage): Promise<ActorContext> {
  const id = headerValue(req, 'x-actor-id')?.trim() || 'anonymous';
  const roles = (headerValue(req, 'x-actor-roles') ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r) => r !== '');
  return Promise.resolve({ id, roles, attributes: {} });
}

/**
 * Rejects a request body that omits a required capability input.
 *
 * A field is missing when the body has no value for it (absent or
 * `undefined`); a body that is not a JSON object counts as empty. Shared by
 * the auto-wired create handler of `sysmara start` and the scaffolded
 * implement-mode create handler, so both answer the same 400 for the same
 * request. Spec defaults ({@link createDefaults}) never fill a required input.
 *
 * @param required - The capability, or the names of its required inputs.
 * @param input - The request body.
 * @throws ValidationError (HTTP 400, `Missing required field: <name>`) for the first missing input.
 */
export function validateRequiredInputs(required: CapabilityInputs | readonly string[], input: unknown): void {
  const names = isStringList(required) ? required : requiredInputNames(required);
  const body = isRecord(input) ? input : {};
  for (const name of names) {
    if (body[name] === undefined) {
      throw new ValidationError(`Missing required field: ${name}`, { field: name });
    }
  }
}

function isStringList(value: CapabilityInputs | readonly string[]): value is readonly string[] {
  return Array.isArray(value);
}


/** Field types whose columns hold text (`uuid` additionally has a format). */
const STRING_TYPES: ReadonlySet<string> = new Set(['string', 'text', 'enum']);
/** Field types whose columns hold integers. */
const INTEGER_TYPES: ReadonlySet<string> = new Set(['integer', 'bigint']);
/** Field types whose columns hold any finite number. */
const NUMBER_TYPES: ReadonlySet<string> = new Set(['number', 'float', 'decimal']);
const BOOLEAN_TYPES: ReadonlySet<string> = new Set(['boolean', 'bool']);
const DATE_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'timestamp']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * Checks a JSON value against an entity field type before it reaches the
 * database, so a wrongly typed value is a 400 instead of a driver error (500)
 * or a silent conversion.
 *
 * - `string`/`text`/`enum`: a string; `uuid`: a UUID string;
 * - `integer`/`bigint`: an integer; `number`/`float`/`decimal`: a finite number;
 * - `boolean`/`bool`: a boolean, or `1`/`0` (returned as `true`/`false`);
 * - `date`/`datetime`/`timestamp`: a string `Date.parse` understands;
 * - `json`: anything; any other type: a string, number or boolean.
 *
 * `null` is always accepted (NOT NULL columns reject it with their own 400).
 * Shared by the auto-wired and the scaffolded handlers via {@link pickWritableInput}.
 *
 * @param field - The field name (reported in `details.field`).
 * @param type - The entity field type.
 * @param value - The value to check.
 * @returns The value to write (booleans given as 1/0 become booleans).
 * @throws ValidationError (HTTP 400, `details: { field, expected }`) when the value does not fit the type.
 */
export function checkFieldValue(field: string, type: string, value: unknown): unknown {
  if (value === null) return value;
  const kind = type.toLowerCase();
  const fail = (expected: string): never => {
    throw new ValidationError(`Invalid value for field "${field}": expected ${expected}`, { field, expected: type });
  };
  if (STRING_TYPES.has(kind)) return typeof value === 'string' ? value : fail('a string');
  if (kind === 'uuid') return typeof value === 'string' && UUID_PATTERN.test(value) ? value : fail('a UUID string');
  if (INTEGER_TYPES.has(kind)) return typeof value === 'number' && Number.isSafeInteger(value) ? value : fail('an integer');
  if (NUMBER_TYPES.has(kind)) return typeof value === 'number' && Number.isFinite(value) ? value : fail('a number');
  if (BOOLEAN_TYPES.has(kind)) {
    if (typeof value === 'boolean') return value;
    return value === 1 || value === 0 ? value === 1 : fail('a boolean');
  }
  if (DATE_TYPES.has(kind)) return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : fail('a date string');
  if (kind === 'json') return value;
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : fail('a scalar value');
}

/**
 * Converts a query-string value to an entity field type (the query-string
 * counterpart of {@link checkFieldValue}): numbers and integers are parsed,
 * `true`/`false`/`1`/`0` become booleans, and dates and UUIDs are checked.
 *
 * @param field - The field name (reported in `details.field`).
 * @param type - The entity field type.
 * @param raw - The raw query value.
 * @returns The value to filter by.
 * @throws ValidationError (HTTP 400, `details: { field, expected }`) when the value does not fit the type.
 */
function queryFieldValue(field: string, type: string, raw: string): unknown {
  const kind = type.toLowerCase();
  if (INTEGER_TYPES.has(kind) || NUMBER_TYPES.has(kind)) {
    return checkFieldValue(field, type, /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN);
  }
  if (BOOLEAN_TYPES.has(kind)) {
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    return checkFieldValue(field, type, raw);
  }
  return kind === 'json' ? raw : checkFieldValue(field, type, raw);
}


/**
 * Picks the fields a create/update writes from a request body.
 *
 * Shared by the auto-wired handlers of `sysmara start` and the scaffolded
 * implement-mode handlers (which read their {@link WritePlan} from the generated wiring), so both
 * accept, drop and reject the same keys. A body that is not a JSON object
 * counts as empty; `undefined` values are skipped.
 *
 * @param body - The request body.
 * @param plan - The plan from {@link capabilityWritePlan}.
 * @returns Only the writable fields of the body, each checked against its column type ({@link checkFieldValue}).
 * @throws ValidationError (HTTP 400, `details: { entity, fields }`) for keys that are neither entity columns nor declared inputs;
 *   (HTTP 400, `details: { field, expected }`) for a value that does not fit its column type.
 */
export function pickWritableInput(body: unknown, plan: WritePlan): Record<string, unknown> {
  if (!isRecord(body)) return {};
  const known = plan.known === null ? null : new Set(plan.known);
  const unknown = known === null ? [] : Object.keys(body).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    throw new ValidationError(
      `Fields [${unknown.join(', ')}] are not defined on entity "${plan.entity}" or as capability inputs`,
      { entity: plan.entity, fields: unknown },
    );
  }
  const picked: Record<string, unknown> = {};
  for (const name of plan.writable) {
    const value = body[name];
    if (value === undefined) continue;
    const type = plan.types[name];
    picked[name] = type === undefined ? value : checkFieldValue(name, type, value);
  }
  return picked;
}


/**
 * Picks the link-entity fields an associate writes from a request.
 *
 * Shared by the auto-wired associate handler of `sysmara start` and the
 * scaffolded implement-mode one (which reads its {@link AssociationWritePlan} from the generated wiring).
 * The body must be a JSON object (absent counts as `{}`); keys that are neither
 * link-entity columns nor declared inputs are a 400; undeclared columns are
 * dropped; the owner foreign key is always taken from the route `:id` — a body
 * value for it is ignored, so a client cannot attach rows to a record it was not
 * authorized against.
 *
 * @param ctx - The handler context (only `body` and `params` are read).
 * @param plan - The plan from {@link associationWritePlan}.
 * @returns The fields to insert into the link entity.
 * @throws ValidationError (HTTP 400) for a non-object body or unknown keys.
 */
export function pickAssociationInput(
  ctx: Pick<HandlerContext, 'body' | 'params'>,
  plan: AssociationWritePlan,
): Record<string, unknown> {
  const data = pickWritableInput(requireObjectBody(ctx.body), plan);
  const ownerId = ctx.params[plan.idParam];
  if (plan.ownerKey !== null && ownerId !== undefined && ownerId !== '') data[plan.ownerKey] = ownerId;
  return data;
}

/**
 * Resolves the link row a dissociate removes and proves it belongs to the
 * owning record the policies were enforced against.
 *
 * The row is named by the body `id` (for a single-entity capability, the
 * route `:id` itself). When the route names an owning record, the row is
 * loaded and must belong to it: its `<owner>_id` column (its own `id` for a
 * single-entity capability) must equal the route `:id`. Otherwise — the row
 * does not exist, belongs to another owner, or the link entity has no owner
 * column to check — the result is a 404, so an actor authorized against one
 * record can never remove links of another. Without a route `:id` (custom
 * routes) there is no owner to scope to and the body id is used as given.
 *
 * Shared by the auto-wired dissociate handler of `sysmara start` and the
 * scaffolded implement-mode one, so both delete (and refuse) the same rows.
 *
 * @param ctx - The handler context (only `body` and `params` are read).
 * @param plan - The capability's {@link AssociationWritePlan} (owner, link entity and owner column).
 * @param findLink - Loads a link row by id (e.g. `(id) => repo.findById(id)`).
 * @returns The id of the link row to delete.
 * @throws ValidationError (HTTP 400) when no row id is given; NotFoundError (HTTP 404) when the row is not the owner's.
 */
export async function resolveDissociationId(
  ctx: Pick<HandlerContext, 'body' | 'params'>,
  plan: AssociationWritePlan,
  findLink: (id: string) => Promise<object | null>,
): Promise<string> {
  const linkIsOwner = plan.entity === plan.owner;
  const ownerId = ctx.params[plan.idParam];
  if (ownerId === undefined || ownerId === '') {
    // No owning record in the route: nothing to scope to (policies ran without a resource).
    const id = associationRecordId(ctx, linkIsOwner, plan.idParam);
    if (!id) throw new ValidationError('Missing required field: id', { field: 'id' });
    return id;
  }
  const notFound = new NotFoundError(`${plan.entity} not found`);
  if (linkIsOwner) {
    // A single-entity dissociate removes exactly the authorized :id record, never another body id.
    const bodyId = associationRecordId(ctx);
    if (bodyId !== undefined && bodyId !== ownerId) throw notFound;
    return ownerId;
  }
  const id = associationRecordId(ctx);
  if (!id) throw new ValidationError('Missing required field: id', { field: 'id' });
  if (plan.ownerKey === null) throw notFound;
  const row = await findLink(id);
  const owner = isRecord(row) ? row[plan.ownerKey] : undefined;
  if (owner === undefined || owner === null || String(owner) !== ownerId) throw notFound;
  return id;
}

/**
 * Returns a request body that must be a JSON object. An absent body
 * (`undefined`/`null`) counts as `{}`; arrays and primitives are rejected.
 * Shared by the auto-wired and scaffolded associate handlers.
 *
 * @param body - The request body.
 * @returns The body as a record.
 * @throws ValidationError (HTTP 400, `details: { field: 'body' }`) if the body is not a JSON object.
 */
export function requireObjectBody(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (!isRecord(body)) {
    throw new ValidationError('Request body must be a JSON object', { field: 'body' });
  }
  return body;
}

/**
 * Parses a pagination query parameter (`limit` / `offset`).
 * Absent or empty values yield the fallback; anything that is not a
 * non-negative integer is rejected instead of being passed on as `NaN`.
 *
 * @param raw - The raw query string value.
 * @param name - Parameter name, used in the error message.
 * @param fallback - Value to use when the parameter is absent.
 * @param max - Largest accepted value (none by default).
 * @returns The parsed non-negative integer.
 * @throws ValidationError (HTTP 400) if the value is malformed or negative (`details: { field }`),
 *   or above `max` (`details: { field, max }`).
 */
export function parsePaginationParam(raw: string | undefined, name: string, fallback: number, max?: number): number {
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new ValidationError(`Invalid ${name}: must be a non-negative integer`, { field: name });
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new ValidationError(`Invalid ${name}: must be a non-negative integer`, { field: name });
  }
  if (max !== undefined && value > max) {
    throw new ValidationError(`Invalid ${name}: must be at most ${max}`, { field: name, max });
  }
  return value;
}


/**
 * Limits a record (or each record of an array) to the given fields; other
 * values pass through unchanged. With `fields === null` the value is returned as is.
 *
 * @param value - A record, an array of records, or anything else.
 * @param fields - The fields to keep (see {@link outputProjection}).
 * @returns The projected value.
 */
export function projectOutput<T>(value: T, fields: readonly string[] | null): T {
  if (fields === null) return value;
  const project = (item: unknown): unknown => {
    if (!isRecord(item)) return item;
    const picked: Record<string, unknown> = {};
    for (const name of fields) {
      if (Object.hasOwn(item, name)) picked[name] = item[name];
    }
    return picked;
  };
  return (Array.isArray(value) ? value.map(project) : project(value)) as T;
}


/** A parsed list query (see {@link parseListQuery}). */
export interface ListQuery {
  /** Equality filters, or `undefined` when there are none. */
  filters?: Record<string, unknown>;
  limit: number;
  offset: number;
  orderBy?: string;
  orderDir?: OrderDirection;
}

/** Default page size of list capabilities. */
export const DEFAULT_LIST_LIMIT = 50;

/** Largest page size a list request may ask for (`?limit=`); larger values are a 400. */
export const DEFAULT_MAX_LIMIT = 1000;

/**
 * Parses the query string of a list request: `limit`, `offset`, `order_by`,
 * `order_dir`, and equality filters (every other key).
 *
 * Shared by the auto-wired list handler of `sysmara start` and the scaffolded
 * implement-mode one (which reads its {@link ListQueryPlan} from the generated wiring), so both accept
 * and reject the same queries.
 *
 * @param query - The request query parameters.
 * @param plan - The plan from {@link listQueryPlan}.
 * @returns The parsed query.
 * @throws ValidationError (HTTP 400): malformed pagination (`details.field`), a `limit` above
 *   {@link DEFAULT_MAX_LIMIT} (`details: { field: 'limit', max }`), an unknown
 *   `order_dir` (`details.field`), filter / `order_by` fields the plan does not allow
 *   (`details: { entity, fields }`), or a filter value that does not fit its column type
 *   (`details: { field, expected }`).
 */
export function parseListQuery(query: Record<string, string>, plan: ListQueryPlan): ListQuery {
  const { limit: limitRaw, offset: offsetRaw, order_by: orderBy, order_dir: orderDirRaw, ...filterParams } = query;
  const limit = parsePaginationParam(limitRaw, 'limit', DEFAULT_LIST_LIMIT, DEFAULT_MAX_LIMIT);
  const offset = parsePaginationParam(offsetRaw, 'offset', 0);
  const filterable = new Set(plan.filterable);
  const rejected = Object.keys(filterParams).filter((key) => !filterable.has(key));
  if (rejected.length > 0) {
    throw new ValidationError(
      `Fields [${rejected.join(', ')}] are not filters of this "${plan.entity}" listing. Filters: [${plan.filterable.join(', ')}]`,
      { entity: plan.entity, fields: rejected },
    );
  }
  if (orderBy !== undefined && orderBy !== '' && !plan.sortable.includes(orderBy)) {
    throw new ValidationError(
      `Cannot order "${plan.entity}" by [${orderBy}]. Sortable fields: [${plan.sortable.join(', ')}]`,
      { entity: plan.entity, fields: [orderBy] },
    );
  }
  const parsed: ListQuery = { limit, offset };
  const filters: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(filterParams)) {
    const type = plan.types[name];
    filters[name] = type === undefined ? raw : queryFieldValue(name, type, raw);
  }
  if (Object.keys(filters).length > 0) parsed.filters = filters;
  if (orderBy !== undefined && orderBy !== '') parsed.orderBy = orderBy;
  if (orderDirRaw !== undefined && orderDirRaw !== '') parsed.orderDir = normalizeOrderDirection(orderDirRaw);
  return parsed;
}

/**
 * The update a transition capability applies: `{ <field>: <to> }` from its
 * wiring (`status: 'updated'` when no transition was resolved). Shared by the
 * auto-wired handler of `sysmara start` and the scaffolded transition handler.
 *
 * @param wiring - The capability wiring (only `transition` is read).
 * @returns The single-field update.
 */
export function transitionUpdate(wiring: Pick<CapabilityWiring, 'transition'>): Record<string, unknown> {
  const transition = wiring.transition ?? { field: DEFAULT_TRANSITION_FIELD, to: 'updated' };
  // fromEntries defines an own property whatever the field is called
  return Object.fromEntries([[transition.field, transition.to]]);
}

/**
 * Options of {@link createWiredHandler}.
 *
 * @property invariants - Invariant validators by name. When given, writes check
 *   `wiring.invariants` before writing; when omitted (as in `sysmara start`), none are checked.
 */
export interface WiredHandlerOptions {
  invariants?: InvariantRegistry;
}

/**
 * Creates the generic handler of a capability from its wiring (see
 * `buildWiring` in model/wiring) — the handler `sysmara start` serves.
 *
 * Capabilities that target an existing record (read/update/delete/transition,
 * and associate/dissociate when the route has `:id`) load that record first
 * and enforce the capability's policies with it as `resource` via
 * {@link authorizeRecord}; create/list enforce policies with
 * {@link enforcePolicies} directly. Either way a violation is a
 * ForbiddenError (HTTP 403), raised before any 400/404 about the target.
 * Responses carry only the declared output fields (`wiring.outputFields`),
 * and list filters are limited to declared inputs ({@link parseListQuery}).
 * Custom capabilities (no verb rule, no declared operation) have no generic
 * behaviour: their handler always throws NotImplementedError (HTTP 501).
 *
 * With `options.invariants`, writes (create, update, transition, associate)
 * check `wiring.invariants` against the candidate record before writing
 * ({@link checkInvariants}; a violation is HTTP 422). `sysmara start` passes
 * no validators — it does not run the app's invariant code — so it checks none.
 *
 * @param wiring - The capability wiring.
 * @param orm - The ORM used for persistence.
 * @param options - `invariants`: validators by invariant name.
 * @returns A route handler for SysmaraServer.
 */
export function createWiredHandler(
  wiring: CapabilityWiring,
  orm: SysmaraORM,
  options: WiredHandlerOptions = {},
): (ctx: HandlerContext) => Promise<unknown> {
  const { capability, operation: op, entity, linkEntity, policies, outputFields } = wiring;
  const registry = options.invariants;
  // Checks the record as it would be stored, before it is written
  const checkCandidate = (candidate: Record<string, unknown>): void => {
    if (registry !== undefined) checkInvariants(wiring.invariants, candidate, registry);
  };
  // Custom capabilities have no generic behaviour: never guess one (501 until implemented).
  if (op === 'custom') {
    return () => Promise.reject(new NotImplementedError(capability));
  }

  return async (ctx: HandlerContext): Promise<unknown> => {
    const repo = orm.repository<Record<string, unknown>>(entity, capability);
    const find = (id: string): Promise<Record<string, unknown> | null> => repo.findById(id);

    switch (op) {
      case 'create': {
        enforcePolicies(policies, ctx.actor, policyContextFor(ctx));
        validateRequiredInputs(wiring.requiredInputs, ctx.body);
        // Only declared inputs are written; required entity fields the request omits get their defaults
        const data = { ...wiring.createDefaults, ...pickWritableInput(ctx.body, wiring.createPlan) };
        checkCandidate(data);
        const result = await repo.create(data);
        return projectOutput(result, outputFields);
      }
      case 'read': {
        const { record } = await authorizeRecord(policies, ctx, find, wiring);
        return projectOutput(record, outputFields);
      }
      case 'list': {
        enforcePolicies(policies, ctx.actor, policyContextFor(ctx));
        const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, wiring.listPlan);
        const results = await repo.findMany(filters, { limit, offset, orderBy, orderDir });
        return { items: projectOutput(results, outputFields), count: results.length, limit, offset };
      }
      case 'update': {
        const { id, record } = await authorizeRecord(policies, ctx, find, wiring);
        // Only declared inputs (never id) are written: undeclared columns such as owner fields are dropped
        const changes = pickWritableInput(ctx.body, wiring.updatePlan);
        checkCandidate({ ...record, ...changes });
        const result = await repo.update(id, changes);
        return projectOutput(result, outputFields);
      }
      case 'delete': {
        const { id } = await authorizeRecord(policies, ctx, find, wiring);
        await repo.delete(id);
        return { success: true, deleted: id };
      }
      case 'transition': {
        const { id, record } = await authorizeRecord(policies, ctx, find, wiring);
        // A transition sets only its field; other body fields are ignored (use an update capability for edits).
        const changes = transitionUpdate(wiring);
        checkCandidate({ ...record, ...changes });
        const result = await repo.update(id, changes);
        return projectOutput(result, outputFields);
      }
      case 'associate': {
        await authorizeOptionalRecord(policies, ctx, find, wiring);
        const assocRepo = orm.repository<Record<string, unknown>>(linkEntity, capability);
        // Same write rule as create, on the link entity; the owner FK comes from :id, not the body
        const data = pickAssociationInput(ctx, wiring.associationPlan);
        checkCandidate(data);
        const result = await assocRepo.create(data);
        return projectOutput(result, outputFields);
      }
      case 'dissociate': {
        await authorizeOptionalRecord(policies, ctx, find, wiring);
        const assocRepo = orm.repository<Record<string, unknown>>(linkEntity, capability);
        // The body id names the association row; it must belong to the :id owner (else 404).
        const id = await resolveDissociationId(ctx, wiring.associationPlan, (rowId) => assocRepo.findById(rowId));
        await assocRepo.delete(id);
        return { success: true, deleted: id };
      }
    }
  };
}

/**
 * Creates the generic handler of a capability straight from the specs
 * (`createWiredHandler(capabilityWiring(cap, specs), orm)`).
 *
 * @param cap - The capability to handle.
 * @param orm - The ORM used for persistence.
 * @param specs - The full system specs (entities and policies).
 * @returns A route handler for SysmaraServer.
 */
export function createCapabilityHandler(
  cap: CapabilitySpec,
  orm: SysmaraORM,
  specs: SystemSpecs,
): (ctx: HandlerContext) => Promise<unknown> {
  return createWiredHandler(capabilityWiring(cap, specs), orm);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A capability route registered by {@link registerCapabilityRoutes} or {@link registerWiredHandlers}. */
export type RegisteredCapabilityRoute = WiredRoute;

/**
 * Registers an auto-wired handler for every capability on the server, at the
 * route in its wiring ({@link buildWiring}) — what `sysmara start` serves.
 *
 * @param server - The server to register routes on.
 * @param specs - The full system specs.
 * @param orm - The ORM used by the handlers.
 * @param options - Passed to every {@link createWiredHandler} (e.g. invariant validators).
 * @returns The registered routes, in capability order.
 */
export function registerCapabilityRoutes(
  server: SysmaraServer,
  specs: SystemSpecs,
  orm: SysmaraORM,
  options: WiredHandlerOptions = {},
): RegisteredCapabilityRoute[] {
  const wiring = buildWiring(specs);
  for (const capability of wiring.capabilities) {
    server.route(capability.route.method, capability.route.path, capability.capability, createWiredHandler(capability, orm, options));
  }
  return wiring.routes;
}

/**
 * A scaffolded capability handler module, as listed by the generated
 * `app/generated/handlers-index.ts`.
 *
 * @property handle - The request handler (`handle<Capability>` of `app/capabilities/<name>.ts`).
 * @property setOrm - Injects the shared ORM instance, called once at registration.
 */
export interface CapabilityHandlerModule {
  handle(ctx: HandlerContext): Promise<unknown>;
  setOrm?(orm: SysmaraORM): void;
}

/**
 * Registers the scaffolded handler modules of a generated app on the server,
 * one per entry of the generated route table — so a capability added to the
 * specs is served after the next `sysmara build` without editing `app/server.ts`.
 *
 * @param server - The server to register routes on.
 * @param routes - The generated route table (`routes` of `app/generated/wiring/index.ts`).
 * @param handlers - Handler modules by capability name (`handlers` of `app/generated/handlers-index.ts`).
 * @param orm - The ORM injected into every handler module.
 * @returns The registered routes, in route-table order.
 * @throws Error naming the capability when the route table lists one without a handler module
 *   (the generated files are out of date: run `sysmara build`).
 */
export function registerWiredHandlers(
  server: SysmaraServer,
  routes: readonly WiredRoute[],
  handlers: Readonly<Record<string, CapabilityHandlerModule>>,
  orm: SysmaraORM,
): RegisteredCapabilityRoute[] {
  const registered: RegisteredCapabilityRoute[] = [];
  for (const route of routes) {
    const handlerModule = Object.hasOwn(handlers, route.capability) ? handlers[route.capability] : undefined;
    if (handlerModule === undefined) {
      throw new Error(`No handler module for capability "${route.capability}". Run "sysmara build" to regenerate app/generated/.`);
    }
    handlerModule.setOrm?.(orm);
    server.route(route.method, route.path, route.capability, (ctx) => handlerModule.handle(ctx));
    registered.push({ method: route.method, path: route.path, capability: route.capability });
  }
  return registered;
}
