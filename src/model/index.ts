/**
 * @module model
 * Shared semantic model derived from specs — the single source of truth for
 * capability operations, routes and transitions.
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
} from './capability-semantics.js';
export type {
  ResolvedCapability,
  CapabilityAssociation,
  RouteShape,
  VerbRule,
} from './capability-semantics.js';
