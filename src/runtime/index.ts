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
} from './errors.js';

export { constraintKind, constraintViolationError } from './constraint-errors.js';
export type { ConstraintKind } from './constraint-errors.js';

export {
  enforcePolicies,
  policyPermits,
  policyConditionsMatch,
  policiesForCapability,
  policyContextFor,
  authorizeRecord,
  authorizeOptionalRecord,
  targetRecordId,
  associationRecordId,
  targetsExistingRecord,
  conditionResourcePaths,
} from './policy-enforcement.js';
export type { PolicyEvaluationContext, AuthorizeRecordOptions } from './policy-enforcement.js';

export {
  createCapabilityHandler,
  createDefaults,
  defaultForField,
  validateRequiredInputs,
  requiredInputNames,
  parsePaginationParam,
  headerActorExtractor,
  capabilityWritePlan,
  pickWritableInput,
  associationWritePlan,
  pickAssociationInput,
  resolveDissociationId,
  requireObjectBody,
  outputProjection,
  projectOutput,
  listQueryPlan,
  parseListQuery,
  checkFieldValue,
  DEFAULT_LIST_LIMIT,
  DEFAULT_MAX_LIMIT,
} from './auto-handlers.js';
export type { CapabilityInputs, CapabilityOutputs, WritePlan, AssociationWritePlan, ListQueryPlan, ListQuery } from './auto-handlers.js';

export { Logger } from './logger.js';
export type { LogLevel } from './logger.js';
