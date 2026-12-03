/**
 * @module model/capability-plans
 * Pure, spec-derived plans for what a capability reads and writes: required
 * inputs, create defaults, write plans (create/update/associate), list query
 * plans and output projections.
 *
 * These are computed once from the specs — by `buildWiring` (model/wiring) for both
 * `sysmara start` (in memory) and the generated `app/generated/wiring/`
 * files — and applied per request by the runtime helpers in
 * `runtime/auto-handlers` (`pickWritableInput`, `parseListQuery`,
 * `projectOutput`, `validateRequiredInputs`). Nothing here touches a request.
 */

import type { EntitySpec } from '../types/index.js';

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

/** The part of a capability `validateRequiredInputs` (runtime) and {@link createDefaults} read. */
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

/** Fields the database or ORM fills on insert; never defaulted by {@link createDefaults}. */
const AUTO_FILLED_FIELDS: ReadonlySet<string> = new Set(['id', 'created_at', 'updated_at']);

/**
 * Default values a create applies for the entity's required fields when the
 * request omits them — whether or not the capability declares them as
 * (optional) inputs. Values come from {@link defaultForField}; `id`,
 * `created_at` and `updated_at` are left to the ORM/database, and the
 * capability's *required* inputs are never defaulted — a request that omits
 * one is rejected by `validateRequiredInputs` (runtime) instead. Shared by the
 * auto-wired create handler and the scaffolded implement-mode create handler
 * (which reads the result from the generated wiring), so both store the same record.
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
 * `pickWritableInput` (runtime).
 *
 * @property entity - The entity being written (`'unknown'` when unresolved).
 * @property writable - Body keys that are written: declared capability inputs that are entity columns.
 * @property known - Body keys a request may send: entity columns plus declared inputs;
 *   `null` when the entity is not in the specs (nothing to check against — the
 *   repository rejects the write itself).
 * @property types - The entity column type of each writable field; values are
 *   checked against it by `checkFieldValue` (runtime) before anything is written.
 */
export interface WritePlan {
  entity: string;
  writable: string[];
  known: string[] | null;
  types: Record<string, string>;
}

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
 * Computes which request-body keys a create/update capability writes.
 *
 * Only the capability's declared `input` fields that are also columns of the
 * entity are written (never `id` on update) — so a client cannot set columns
 * the capability does not expose, such as an owner field read by an
 * `is_owner` policy. Keys that are neither entity columns nor declared inputs
 * are unknown and rejected by `pickWritableInput` (runtime).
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
 * What an associate capability may write into its link entity, computed by
 * {@link associationWritePlan} and applied by `pickAssociationInput` (runtime).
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
 * scaffolded handlers (which read the result from the generated wiring), so both return the same fields.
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
 * What a list capability accepts in its query string, computed by
 * {@link listQueryPlan} and applied by `parseListQuery` (runtime).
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
