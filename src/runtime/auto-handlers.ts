/**
 * @module runtime/auto-handlers
 * Generic, spec-driven capability handlers used by `sysmara start`: policy
 * enforcement (shared with scaffolded handlers via policy-enforcement.ts)
 * followed by the CRUD/transition/association operation resolved by
 * model/capability-semantics.ts.
 */

import type { IncomingMessage } from 'node:http';
import type { HandlerContext, CapabilitySpec, SystemSpecs, EntitySpec, ActorContext } from '../types/index.js';
import type { SysmaraORM } from '../database/adapters/sysmara-orm/orm.js';
import { resolveCapability } from '../model/capability-semantics.js';
import type { CapabilityRoute } from '../types/index.js';
import { NotFoundError, NotImplementedError, ValidationError } from './errors.js';
import { normalizeOrderDirection } from '../database/adapters/sysmara-orm/query-builder.js';
import type { OrderDirection } from '../database/adapters/sysmara-orm/query-builder.js';
import {
  associationRecordId,
  authorizeOptionalRecord,
  authorizeRecord,
  enforcePolicies,
  policiesForCapability,
  policyContextFor,
} from './policy-enforcement.js';
import type { SysmaraServer } from './server.js';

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
 * Returns a sensible default value for an entity field.
 * Used to populate required entity fields that the capability input doesn't provide.
 * Inspects field name, type, description, and constraints for hints.
 */
export function defaultForField(field: { name: string; type: string; description?: string; constraints?: Array<{ type: string; value: unknown }> }): unknown {
  // Check for enum constraint — use first enum value
  if (field.constraints) {
    const enumConstraint = field.constraints.find(c => c.type === 'enum');
    if (enumConstraint && Array.isArray(enumConstraint.value) && enumConstraint.value.length > 0) {
      return enumConstraint.value[0];
    }
  }

  // Check description for pipe-separated values (e.g., "pending | in_progress | done")
  if (field.description) {
    const pipeMatch = field.description.match(/^(\w+)\s*\|/);
    if (pipeMatch) {
      return pipeMatch[1];
    }
  }

  // Common field name heuristics
  const name = field.name.toLowerCase();
  if (name === 'status') return 'pending';
  if (name === 'role') return 'user';
  if (name === 'type' || name === 'kind') return 'default';

  switch (field.type.toLowerCase()) {
    case 'string':
    case 'text':
    case 'enum':
      return '';
    case 'number':
    case 'integer':
    case 'float':
    case 'decimal':
    case 'bigint':
      return 0;
    case 'boolean':
    case 'bool':
      return false;
    default:
      return '';
  }
}

/** The part of a capability {@link validateRequiredInputs} and {@link createDefaults} read. */
export interface CapabilityInputs {
  input: ReadonlyArray<{ name: string; required: boolean }>;
}

/**
 * Names of the capability's required inputs, in declaration order.
 *
 * @param capability - The capability (or just its `input` list).
 * @returns The required input field names.
 */
export function requiredInputNames(capability: CapabilityInputs): string[] {
  return capability.input.filter((field) => field.required).map((field) => field.name);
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

/** Fields the database or ORM fills on insert; never defaulted by {@link createDefaults}. */
const AUTO_FILLED_FIELDS: ReadonlySet<string> = new Set(['id', 'created_at', 'updated_at']);

/**
 * Default values a create applies for the entity's required fields when the
 * request omits them — whether or not the capability declares them as
 * (optional) inputs. Values come from {@link defaultForField}; `id`,
 * `created_at` and `updated_at` are left to the ORM/database, and the
 * capability's *required* inputs are never defaulted — a request that omits
 * one is rejected by {@link validateRequiredInputs} instead. Shared by the
 * auto-wired create handler and the scaffolded implement-mode create handler
 * (which inlines the result), so both store the same record.
 *
 * @param entity - The entity being created, if known.
 * @param capability - The create capability; its required inputs get no default.
 * @returns Field name → default value.
 */
export function createDefaults(entity: EntitySpec | undefined, capability?: CapabilityInputs): Record<string, unknown> {
  const requiredInputs = new Set(capability ? requiredInputNames(capability) : []);
  const defaults: Record<string, unknown> = {};
  for (const field of entity?.fields ?? []) {
    if (field.required && !AUTO_FILLED_FIELDS.has(field.name) && !requiredInputs.has(field.name)) {
      defaults[field.name] = defaultForField(field);
    }
  }
  return defaults;
}

/**
 * What a create/update capability may write, computed from the specs by
 * {@link capabilityWritePlan} and applied to a request body by
 * {@link pickWritableInput}.
 *
 * @property entity - The entity being written (`'unknown'` when unresolved).
 * @property writable - Body keys that are written: declared capability inputs that are entity columns.
 * @property known - Body keys a request may send: entity columns plus declared inputs;
 *   `null` when the entity is not in the specs (nothing to check against — the
 *   repository rejects the write itself).
 * @property types - The entity column type of each writable field; values are
 *   checked against it by {@link checkFieldValue} before anything is written.
 */
export interface WritePlan {
  entity: string;
  writable: string[];
  known: string[] | null;
  types: Record<string, string>;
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

/** The column types of `names` on `entity` (fields the entity does not define are left out). */
function fieldTypes(entity: EntitySpec | undefined, names: readonly string[]): Record<string, string> {
  const types: Record<string, string> = {};
  for (const name of names) {
    const field = entity?.fields.find((f) => f.name === name);
    if (field) types[name] = field.type;
  }
  return types;
}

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
 * Computes which request-body keys a create/update capability writes.
 *
 * Only the capability's declared `input` fields that are also columns of the
 * entity are written (never `id` on update) — so a client cannot set columns
 * the capability does not expose, such as an owner field read by an
 * `is_owner` policy. Keys that are neither entity columns nor declared inputs
 * are unknown and rejected by {@link pickWritableInput}.
 *
 * @param entity - The entity being written, if known.
 * @param capability - The capability (or just its `input` list).
 * @param operation - `create` or `update`.
 * @returns The write plan.
 */
export function capabilityWritePlan(
  entity: EntitySpec | undefined,
  capability: CapabilityInputs,
  operation: 'create' | 'update',
): WritePlan {
  const columns = (entity?.fields ?? []).map((field) => field.name);
  const columnSet = new Set(columns);
  const declared = capability.input.map((field) => field.name);
  const writable = declared.filter((name) => columnSet.has(name) && (operation === 'create' || name !== 'id'));
  const types = fieldTypes(entity, writable);
  if (!entity) return { entity: 'unknown', writable, known: null, types };
  return { entity: entity.name, writable, known: [...new Set([...columns, ...declared])], types };
}

/**
 * Picks the fields a create/update writes from a request body.
 *
 * Shared by the auto-wired handlers of `sysmara start` and the scaffolded
 * implement-mode handlers (which inline their {@link WritePlan}), so both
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
 * What an associate capability may write into its link entity, computed by
 * {@link associationWritePlan} and applied by {@link pickAssociationInput}.
 *
 * @property owner - The owning entity (the record the route `:id` names).
 * @property ownerKey - The link-entity column holding the owning record's id
 *   (`<owner>_id`), which is set from the route `:id` and never from the body
 *   (it is excluded from `writable`); `null` when the link entity is the owner
 *   or has no such column.
 * @property idParam - The route parameter naming the owning record (`id`
 *   unless the capability's explicit route names it otherwise).
 */
export interface AssociationWritePlan extends WritePlan {
  owner: string;
  ownerKey: string | null;
  idParam: string;
}

/**
 * Computes which request-body keys an associate capability writes into its
 * link entity: the same rule as create ({@link capabilityWritePlan}) applied
 * to the link entity — only declared inputs that are link-entity columns — plus
 * the owner foreign key, which comes from the route `:id` (the record the
 * policies were enforced against), not from the body.
 *
 * @param link - The link entity spec (the rows the capability creates), if known.
 * @param owner - The owning entity's name (the record the route `:id` names).
 * @param capability - The capability (or just its `input` list).
 * @param idParam - The route parameter naming the owning record (default `id`).
 * @returns The association write plan.
 */
export function associationWritePlan(
  link: EntitySpec | undefined,
  owner: string,
  capability: CapabilityInputs,
  idParam = 'id',
): AssociationWritePlan {
  const plan = capabilityWritePlan(link, capability, 'create');
  const key = `${owner}_id`;
  const ownerKey = link !== undefined && link.name !== owner && link.fields.some((f) => f.name === key) ? key : null;
  // The owner FK is never written from the body (it stays a known key, so sending it is not a 400)
  const writable = ownerKey === null ? plan.writable : plan.writable.filter((name) => name !== ownerKey);
  const types = Object.fromEntries(Object.entries(plan.types).filter(([name]) => writable.includes(name)));
  return { ...plan, writable, types, owner, ownerKey, idParam };
}

/**
 * Picks the link-entity fields an associate writes from a request.
 *
 * Shared by the auto-wired associate handler of `sysmara start` and the
 * scaffolded implement-mode one (which inlines its {@link AssociationWritePlan}).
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

/** The part of a capability {@link outputProjection} reads. */
export interface CapabilityOutputs {
  output: ReadonlyArray<{ name: string }>;
}

/**
 * The entity fields a capability's responses are limited to: its declared
 * `output` fields that are columns of `entity`, in declaration order.
 *
 * `null` means "the whole record" — when the capability declares no outputs,
 * or its outputs name no entity column (e.g. `output: [{ name: user, type: user }]`
 * or a `{ name: items, type: list }` wrapper). Shared by the auto-wired and the
 * scaffolded handlers (which inline the result), so both return the same fields.
 *
 * @param entity - The entity whose records the capability returns, if known.
 * @param capability - The capability (or just its `output` list).
 * @returns The fields to keep, or `null` to return records unchanged.
 */
export function outputProjection(entity: EntitySpec | undefined, capability: CapabilityOutputs): string[] | null {
  const columns = new Set((entity?.fields ?? []).map((field) => field.name));
  const fields = capability.output.map((field) => field.name).filter((name) => columns.has(name));
  return fields.length > 0 ? [...new Set(fields)] : null;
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

/**
 * What a list capability accepts in its query string, computed by
 * {@link listQueryPlan} and applied by {@link parseListQuery}.
 *
 * @property entity - The listed entity (`'unknown'` when unresolved).
 * @property filterable - Query keys that filter: declared capability inputs that are entity columns.
 * @property sortable - Fields `order_by` may name: the declared output fields, else every entity column.
 * @property types - The column type of each filterable field (filter values are converted to it).
 */
export interface ListQueryPlan {
  entity: string;
  filterable: string[];
  sortable: string[];
  types: Record<string, string>;
}

/**
 * Computes which query parameters a list capability accepts. Filters are
 * restricted to declared inputs (so a client cannot probe columns such as a
 * password hash through `?password_hash=...`), and ordering to the fields the
 * response exposes.
 *
 * @param entity - The listed entity, if known.
 * @param capability - The capability's `input` and `output` lists.
 * @returns The list query plan.
 */
export function listQueryPlan(entity: EntitySpec | undefined, capability: CapabilityInputs & CapabilityOutputs): ListQueryPlan {
  const columns = (entity?.fields ?? []).map((field) => field.name);
  const columnSet = new Set(columns);
  const filterable = [...new Set(capability.input.map((field) => field.name).filter((name) => columnSet.has(name)))];
  return {
    entity: entity?.name ?? 'unknown',
    filterable,
    sortable: outputProjection(entity, capability) ?? columns,
    types: fieldTypes(entity, filterable),
  };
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
 * implement-mode one (which inlines its {@link ListQueryPlan}), so both accept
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
 * Creates a generic handler for a capability that routes through the ORM.
 *
 * Capabilities that target an existing record (read/update/delete/transition,
 * and associate/dissociate when the route has `:id`) load that record first
 * and enforce the capability's policies with it as `resource` via
 * {@link authorizeRecord}; create/list enforce policies with
 * {@link enforcePolicies} directly. Either way a violation is a
 * ForbiddenError (HTTP 403), raised before any 400/404 about the target. The
 * operation itself is the one resolved by `resolveCapability`; responses carry
 * only the declared output fields ({@link outputProjection}), and list filters
 * are limited to declared inputs ({@link parseListQuery}). Custom capabilities
 * (no verb rule, no declared operation) have no generic behaviour: their
 * handler always throws NotImplementedError (HTTP 501).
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
  const resolved = resolveCapability(cap, specs);
  // Custom capabilities have no generic behaviour: never guess one (501 until implemented).
  if (resolved.operation === 'custom') {
    return () => Promise.reject(new NotImplementedError(cap.name));
  }
  const op = resolved.operation;
  // Associations target their owning entity (`:id`) and write rows of their link entity.
  const primaryEntity = resolved.association?.owner ?? cap.entities[0] ?? 'unknown';
  const linkEntity = resolved.association?.link ?? primaryEntity;
  const entity = specs.entities.find((e: EntitySpec) => e.name === primaryEntity);
  const policies = policiesForCapability(cap, specs);
  // The route parameter naming the target record (`:id` unless an explicit route names it otherwise)
  const idParam = resolved.idParam ?? 'id';
  const target = { operation: op, entity: primaryEntity, idParam };
  const createPlan = capabilityWritePlan(entity, cap, 'create');
  const updatePlan = capabilityWritePlan(entity, cap, 'update');
  const linkSpec = specs.entities.find((e: EntitySpec) => e.name === linkEntity);
  const associationPlan = associationWritePlan(linkSpec, primaryEntity, cap, idParam);
  const listPlan = listQueryPlan(entity, cap);
  // Responses carry only the declared output fields (of the link entity for associate)
  const projection = outputProjection(op === 'associate' ? linkSpec : entity, cap);

  return async (ctx: HandlerContext): Promise<unknown> => {
    const repo = orm.repository<Record<string, unknown>>(primaryEntity, cap.name);
    const find = (id: string): Promise<Record<string, unknown> | null> => repo.findById(id);

    switch (op) {
      case 'create': {
        enforcePolicies(policies, ctx.actor, policyContextFor(ctx));
        validateRequiredInputs(cap, ctx.body);
        // Only declared inputs are written; required entity fields the request omits get their defaults
        const input = pickWritableInput(ctx.body, createPlan);
        const result = await repo.create({ ...createDefaults(entity, cap), ...input });
        return projectOutput(result, projection);
      }
      case 'read': {
        const { record } = await authorizeRecord(policies, ctx, find, target);
        return projectOutput(record, projection);
      }
      case 'list': {
        enforcePolicies(policies, ctx.actor, policyContextFor(ctx));
        const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, listPlan);
        const results = await repo.findMany(filters, { limit, offset, orderBy, orderDir });
        return { items: projectOutput(results, projection), count: results.length, limit, offset };
      }
      case 'update': {
        const { id } = await authorizeRecord(policies, ctx, find, target);
        // Only declared inputs (never id) are written: undeclared columns such as owner fields are dropped
        const result = await repo.update(id, pickWritableInput(ctx.body, updatePlan));
        return projectOutput(result, projection);
      }
      case 'delete': {
        const { id } = await authorizeRecord(policies, ctx, find, target);
        await repo.delete(id);
        return { success: true, deleted: id };
      }
      case 'transition': {
        const { id } = await authorizeRecord(policies, ctx, find, target);
        // A transition sets only its field; other body fields are ignored (use an update capability for edits).
        const transition = resolved.transition ?? { field: 'status', to: 'updated' };
        const result = await repo.update(id, { [transition.field]: transition.to });
        return projectOutput(result, projection);
      }
      case 'associate': {
        await authorizeOptionalRecord(policies, ctx, find, target);
        const assocRepo = orm.repository<Record<string, unknown>>(linkEntity, cap.name);
        // Same write rule as create, on the link entity; the owner FK comes from :id, not the body
        const result = await assocRepo.create(pickAssociationInput(ctx, associationPlan));
        return projectOutput(result, projection);
      }
      case 'dissociate': {
        await authorizeOptionalRecord(policies, ctx, find, target);
        const assocRepo = orm.repository<Record<string, unknown>>(linkEntity, cap.name);
        // The body id names the association row; it must belong to the :id owner (else 404).
        const id = await resolveDissociationId(ctx, associationPlan, (rowId) => assocRepo.findById(rowId));
        await assocRepo.delete(id);
        return { success: true, deleted: id };
      }
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A capability route registered by {@link registerCapabilityRoutes}. */
export interface RegisteredCapabilityRoute extends CapabilityRoute {
  capability: string;
}

/**
 * Registers an auto-wired handler for every capability on the server, at the
 * route resolved by `resolveCapability`.
 *
 * @param server - The server to register routes on.
 * @param specs - The full system specs.
 * @param orm - The ORM used by the handlers.
 * @returns The registered routes, in capability order.
 */
export function registerCapabilityRoutes(
  server: SysmaraServer,
  specs: SystemSpecs,
  orm: SysmaraORM,
): RegisteredCapabilityRoute[] {
  const registered: RegisteredCapabilityRoute[] = [];
  for (const cap of specs.capabilities) {
    const { method, path } = resolveCapability(cap, specs).route;
    server.route(method, path, cap.name, createCapabilityHandler(cap, orm, specs));
    registered.push({ method, path, capability: cap.name });
  }
  return registered;
}
