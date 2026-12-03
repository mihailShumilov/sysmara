/**
 * @module runtime
 * Public API barrel for the SysMARA runtime layer. Re-exports the HTTP server,
 * router, configuration utilities, structured error classes, policy
 * enforcement, auto-wired capability handlers, and logger.
 */

export { Router } from './router.js';
export type { Route, Handler } from './router.js';

export { SysmaraServer, DEFAULT_MAX_BODY_SIZE } from './server.js';
export type { ServerOptions } from './server.js';

export { loadConfig, resolveConfig, ConfigError } from './config.js';
export type { ConfigIssue } from './config.js';

export {
  SysmaraError,
  NotFoundError,
  ValidationError,
  ForbiddenError,
  BadRequestError,
  ConflictError,
  PayloadTooLargeError,
  NotImplementedError,
  InvariantViolationError,
} from './errors.js';

export { checkInvariants } from './invariants.js';
export type { InvariantViolation, InvariantValidator, InvariantRegistry } from './invariants.js';

export { constraintKind, constraintViolationError } from './constraint-errors.js';
export type { ConstraintKind } from './constraint-errors.js';

export {
  enforcePolicies,
  policyPermits,
  policyConditionsMatch,
  policyContextFor,
  authorizeRecord,
  authorizeOptionalRecord,
  targetRecordId,
  associationRecordId,
} from './policy-enforcement.js';
export type { PolicyEvaluationContext, AuthorizeRecordOptions } from './policy-enforcement.js';

export {
  createCapabilityHandler,
  createWiredHandler,
  registerCapabilityRoutes,
  registerWiredHandlers,
  transitionUpdate,
  validateRequiredInputs,
  parsePaginationParam,
  headerActorExtractor,
  pickWritableInput,
  pickAssociationInput,
  resolveDissociationId,
  requireObjectBody,
  projectOutput,
  parseListQuery,
  checkFieldValue,
  DEFAULT_LIST_LIMIT,
  DEFAULT_MAX_LIMIT,
} from './auto-handlers.js';
export type { ListQuery, CapabilityHandlerModule, RegisteredCapabilityRoute, WiredHandlerOptions } from './auto-handlers.js';

// Spec-derived planners live in model/ (pure, no request handling); they are
// re-exported here so their public names stay importable from the runtime.
export {
  createDefaults,
  defaultForField,
  requiredInputNames,
  capabilityWritePlan,
  associationWritePlan,
  outputProjection,
  listQueryPlan,
  policiesForCapability,
  targetsExistingRecord,
  conditionResourcePaths,
  undeclaredPolicy,
  buildWiring,
  capabilityWiring,
} from '../model/index.js';
export type {
  CapabilityInputs,
  CapabilityOutputs,
  WritePlan,
  AssociationWritePlan,
  ListQueryPlan,
  CapabilityWiring,
  SystemWiring,
  WiredRoute,
} from '../model/index.js';

export { Logger } from './logger.js';
export type { LogLevel } from './logger.js';
