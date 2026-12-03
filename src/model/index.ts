/**
 * @module model
 * Shared semantic model derived from specs — the single source of truth for
 * capability operations, routes and transitions, and for the spec-derived plans
 * (write plans, list plans, projections, policies) every consumer applies.
 * Pure: never imports the runtime.
 */

export {
  VERB_RULES,
  CAPABILITY_OPERATIONS,
  DEFAULT_TRANSITION_FIELD,
  resolveCapability,
  matchVerbRule,
  pluralizeResource,
  resourceBasePath,
  resolveAssociation,
  resolveIdParam,
  routeParams,
  sqlOperationOf,
  hasTransitionTarget,
  routeKey,
  normalizeRoutePath,
  indexEntities,
} from './capability-semantics.js';
export type {
  ResolvedCapability,
  CapabilityAssociation,
  RouteShape,
  VerbRule,
  EntityIndex,
  SemanticsOrigin,
  SemanticsSource,
} from './capability-semantics.js';

export {
  defaultForField,
  requiredInputNames,
  createDefaults,
  capabilityWritePlan,
  associationWritePlan,
  outputProjection,
  listQueryPlan,
} from './capability-plans.js';
export type {
  CapabilityInputs,
  CapabilityOutputs,
  WritePlan,
  AssociationWritePlan,
  ListQueryPlan,
} from './capability-plans.js';

export { buildWiring, capabilityWiring } from './wiring.js';
export type { CapabilityWiring, SystemWiring, WiredRoute } from './wiring.js';

export {
  ACTOR_ROOTS,
  CONTEXT_ROOTS,
  isPolicyReference,
  conditionResourcePaths,
  targetsExistingRecord,
  undeclaredPolicy,
  policiesForCapability,
} from './policy-paths.js';
