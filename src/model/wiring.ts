/**
 * @module model/wiring
 * The capability wiring: everything a server needs to serve a capability,
 * resolved once from the specs — route, operation, target entities,
 * policies, write/list plans, defaults, required inputs, output projection
 * and transition.
 *
 * There is exactly one producer, {@link buildWiring}. `sysmara start` uses
 * its result in memory; `sysmara build` serializes the same result into the
 * generated zone (`app/generated/wiring/`), which the scaffolded handlers,
 * policies and server import. Editing a spec and rebuilding therefore
 * changes a generated app's behaviour without touching editable files.
 */

import type {
  CapabilityOperation,
  CapabilityRoute,
  CapabilitySpec,
  CapabilityTransition,
  EntitySpec,
  InvariantSpec,
  PolicySpec,
  SystemSpecs,
} from '../types/index.js';
import { indexEntities, resolveCapability } from './capability-semantics.js';
import type { EntityIndex } from './capability-semantics.js';
import {
  associationWritePlan,
  capabilityWritePlan,
  createDefaults,
  listQueryPlan,
  outputProjection,
  requiredInputNames,
} from './capability-plans.js';
import type { AssociationWritePlan, ListQueryPlan, WritePlan } from './capability-plans.js';
import { policiesForCapability } from './policy-paths.js';
import { compareCodePoints } from '../shared/code-point-order.js';

/**
 * The resolved wiring of one capability.
 *
 * Every field is always present (absent values are `null`), so the generated
 * wiring files have one shape and handlers never need to narrow.
 *
 * @property capability - The capability name.
 * @property operation - The resolved operation (see `resolveCapability`).
 * @property route - The HTTP route that serves it.
 * @property idParam - The route parameter naming the target record (`id` unless an explicit route names another).
 * @property entity - The entity the capability targets (the owner for associations; `'unknown'` without entities).
 * @property linkEntity - The entity whose rows associate/dissociate write (equals `entity` otherwise).
 * @property policies - The policies enforced, in declaration order; undefined names fail closed (deny).
 * @property requiredInputs - Required input names (a create without one is a 400).
 * @property createDefaults - Defaults for required entity fields a create request omits.
 * @property createPlan - What a create may write.
 * @property updatePlan - What an update may write (never `id`).
 * @property associationPlan - What an associate may write into the link entity, and how a dissociate scopes rows.
 * @property listPlan - The filters and orderings a list accepts.
 * @property outputFields - The fields responses are limited to, or `null` for whole records.
 * @property transition - The field and value a transition sets, or `null` for other operations.
 * @property invariants - The runtime invariants (`enforcement: runtime` or `both`) of the record the
 *   capability writes — `entity`, or `linkEntity` for associate — in declaration order. Write handlers
 *   check them by name before writing (see `checkInvariants`); undeclared names and invariants of
 *   other entities are left out.
 */
export interface CapabilityWiring {
  capability: string;
  operation: CapabilityOperation;
  route: CapabilityRoute;
  idParam: string;
  entity: string;
  linkEntity: string;
  policies: PolicySpec[];
  requiredInputs: string[];
  createDefaults: Record<string, unknown>;
  createPlan: WritePlan;
  updatePlan: WritePlan;
  associationPlan: AssociationWritePlan;
  listPlan: ListQueryPlan;
  outputFields: string[] | null;
  transition: CapabilityTransition | null;
  invariants: string[];
}

/** One entry of the route table: the route serving a capability. */
export interface WiredRoute extends CapabilityRoute {
  capability: string;
}

/**
 * The wiring of a whole system.
 *
 * @property capabilities - One entry per capability, in spec order.
 * @property routes - The route table, in spec order (the order routes are registered in).
 * @property policies - Every declared policy by name, keys in code-point order.
 */
export interface SystemWiring {
  capabilities: CapabilityWiring[];
  routes: WiredRoute[];
  policies: Record<string, PolicySpec>;
}

/**
 * The specs the wiring reads. `invariants` is optional so callers that only
 * resolve routes and plans need not pass it (no invariant is then wired).
 */
type WiringSpecs = Pick<SystemSpecs, 'entities' | 'policies'> & Partial<Pick<SystemSpecs, 'invariants'>>;

/** The runtime invariants of `entity` among a capability's invariants, in declaration order. */
function runtimeInvariants(cap: CapabilitySpec, entity: string, invariants: ReadonlyMap<string, InvariantSpec>): string[] {
  return cap.invariants.filter((name, i) => {
    const spec = invariants.get(name);
    // Listed twice: check it once
    return spec !== undefined && spec.entity === entity && spec.enforcement !== 'compile' && cap.invariants.indexOf(name) === i;
  });
}

/** Name indexes shared by every capability of one {@link buildWiring} call. */
interface WiringIndex {
  entities: ReadonlyMap<string, EntitySpec>;
  invariants: ReadonlyMap<string, InvariantSpec>;
  policies: ReadonlyMap<string, PolicySpec>;
  /** First-declared entity per name, for capability resolution (see `indexEntities`). */
  semantics: EntityIndex;
}

function indexSpecs(specs: WiringSpecs): WiringIndex {
  return {
    entities: new Map(specs.entities.map((e) => [e.name, e])),
    invariants: new Map((specs.invariants ?? []).map((i) => [i.name, i])),
    policies: new Map(specs.policies.map((p) => [p.name, p])),
    semantics: indexEntities(specs),
  };
}

/**
 * Resolves the wiring of one capability.
 *
 * @param cap - The capability.
 * @param specs - The system specs (entities, policies and invariants are read).
 * @param index - Precomputed name indexes (used by {@link buildWiring}; built on demand otherwise).
 * @returns The capability's wiring.
 */
export function capabilityWiring(
  cap: CapabilitySpec,
  specs: WiringSpecs,
  index: WiringIndex = indexSpecs(specs),
): CapabilityWiring {
  const resolved = resolveCapability(cap, specs, index.semantics);
  const operation = resolved.operation;
  // Associations target their owning entity (route :id) and write rows of their link entity.
  const entity = resolved.association?.owner ?? cap.entities[0] ?? 'unknown';
  const linkEntity = resolved.association?.link ?? entity;
  const entitySpec = index.entities.get(entity);
  const linkSpec = index.entities.get(linkEntity);
  const idParam = resolved.idParam ?? 'id';
  return {
    capability: cap.name,
    operation,
    route: { method: resolved.route.method, path: resolved.route.path },
    idParam,
    entity,
    linkEntity,
    policies: policiesForCapability(cap, specs, index.policies),
    requiredInputs: requiredInputNames(cap),
    createDefaults: createDefaults(entitySpec, cap),
    createPlan: capabilityWritePlan(entitySpec, cap, 'create'),
    updatePlan: capabilityWritePlan(entitySpec, cap, 'update'),
    associationPlan: associationWritePlan(linkSpec, entity, cap, idParam),
    listPlan: listQueryPlan(entitySpec, cap),
    // Responses carry only the declared output fields (of the link entity for associate)
    outputFields: outputProjection(operation === 'associate' ? linkSpec : entitySpec, cap),
    transition: resolved.transition ? { field: resolved.transition.field, to: resolved.transition.to } : null,
    invariants: runtimeInvariants(cap, operation === 'associate' ? linkEntity : entity, index.invariants),
  };
}

/**
 * Resolves the wiring of every capability, the route table and the policy
 * table. The single producer of wiring data: `sysmara start` serves its
 * result directly and `sysmara build` serializes it into `app/generated/wiring/`.
 *
 * @param specs - The system specs.
 * @returns The system wiring.
 */
export function buildWiring(specs: WiringSpecs & Pick<SystemSpecs, 'capabilities'>): SystemWiring {
  const index = indexSpecs(specs);
  const capabilities = specs.capabilities.map((cap) => capabilityWiring(cap, specs, index));
  const routes = capabilities.map((w) => ({ method: w.route.method, path: w.route.path, capability: w.capability }));
  // fromEntries defines own properties, so any policy name (even `__proto__`) is a plain key
  const policies: Record<string, PolicySpec> = Object.fromEntries(
    [...index.policies].sort(([a], [b]) => compareCodePoints(a, b)),
  );
  return { capabilities, routes, policies };
}
