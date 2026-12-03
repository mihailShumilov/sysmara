/**
 * @module @sysmara/core
 * Root barrel of the SysMARA core library: the stable public API — types,
 * spec parsing, graph, compiler, scaffold, diagnostics, impact, change plans,
 * the runtime server and the helpers generated code imports, safety,
 * invariants, boundaries, database adapters, the ORM and flows.
 *
 * Lower-level building blocks are exported from subpaths only:
 * `@sysmara/core/runtime` (request helpers and planners),
 * `@sysmara/core/model` (verb rules, route helpers, write/list plans),
 * `@sysmara/core/spec`, `/graph`, `/compiler` and `/diagnostics`.
 */

// Core types
export * from './types/index.js';

// Spec system — parsing and validation
export { parseSpecDirectory, crossValidate } from './spec/index.js';
export {
  entitySpecSchema,
  capabilitySpecSchema,
  capabilityOperationSchema,
  capabilityRouteSchema,
  capabilityTransitionSchema,
  policySpecSchema,
  invariantSpecSchema,
  moduleSpecSchema,
  flowSpecSchema,
  safeEditZoneSpecSchema,
  glossaryTermSchema,
  specErrorMap,
} from './spec/index.js';

// Graph — system dependency graph and module map generation
export { buildSystemGraph, buildSystemMap } from './graph/index.js';

// Compiler — capability-to-TypeScript code generation
export { compileCapabilities, compileWiring } from './compiler/index.js';
export type { CompilerOutput, GeneratedFile, WiringFile } from './compiler/index.js';

// Scaffold — spec-driven implementation stub generator
export { scaffoldSpecs } from './scaffold/index.js';
export type { ScaffoldOutput, ScaffoldFile, ScaffoldOptions } from './scaffold/index.js';

// Diagnostics — system-wide health reporting
export { runDiagnostics, formatDiagnosticsTerminal, formatDiagnosticsJSON } from './diagnostics/index.js';
export type { DiagnosticsOptions } from './diagnostics/index.js';

// Impact — dependency-aware change impact analysis
export { analyzeImpact } from './impact/index.js';
export { formatImpactTerminal, formatImpactJSON } from './impact/index.js';

// Change Plan Protocol — structured change planning
export { generateChangePlan, createEmptyPlan } from './plan/index.js';
export { renderChangePlanMarkdown, renderChangePlanJSON, renderChangePlanTerminal } from './plan/index.js';
export {
  changePlanSchema,
  capabilityChangeSchema,
  affectedItemSchema,
  changePlanSummarySchema,
  riskLevelSchema,
} from './plan/index.js';
export type { PlanRequest } from './plan/index.js';

// Runtime — HTTP server, router, config, errors, and logger
export { SysmaraServer, DEFAULT_MAX_BODY_SIZE } from './runtime/index.js';
export { Router } from './runtime/index.js';
export { loadConfig, resolveConfig, ConfigError } from './runtime/index.js';
export type { ConfigIssue } from './runtime/index.js';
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
  checkInvariants,
  constraintKind,
  constraintViolationError,
} from './runtime/index.js';
export type { ConstraintKind, InvariantViolation, InvariantValidator, InvariantRegistry } from './runtime/index.js';
export { Logger } from './runtime/index.js';
// Runtime helpers that generated handlers, policies, services and server.ts
// import, plus the wiring API. Lower-level planners and request helpers
// (capabilityWritePlan, policyConditionsMatch, targetRecordId, ...) are
// exported from '@sysmara/core/runtime' and '@sysmara/core/model' only.
export {
  enforcePolicies,
  policyPermits,
  policyContextFor,
  authorizeRecord,
  authorizeOptionalRecord,
  createWiredHandler,
  registerWiredHandlers,
  transitionUpdate,
  undeclaredPolicy,
  buildWiring,
  capabilityWiring,
  validateRequiredInputs,
  headerActorExtractor,
  pickWritableInput,
  pickAssociationInput,
  resolveDissociationId,
  projectOutput,
  parseListQuery,
} from './runtime/index.js';
export type {
  PolicyEvaluationContext,
  AuthorizeRecordOptions,
  WritePlan,
  AssociationWritePlan,
  ListQueryPlan,
  ListQuery,
  CapabilityWiring,
  SystemWiring,
  WiredRoute,
  CapabilityHandlerModule,
  RegisteredCapabilityRoute,
  WiredHandlerOptions,
} from './runtime/index.js';

// Safety — edit zone validation and boundary enforcement
export { validateEditZones, checkBoundaryViolations } from './safety/index.js';
export type { ZoneViolation, EditZoneValidationOptions } from './safety/index.js';

// Invariants — spec validation and resolution for entities and capabilities
export { validateInvariantSpecs, resolveInvariantsForEntity, resolveInvariantsForCapability } from './invariants/index.js';

// Boundaries — module dependency rules, capability scope, and cycle detection
export { validateModuleBoundaries, validateCapabilityBoundaries, detectModuleCycles } from './boundaries/index.js';

// Model — how a capability is served. The verb table, route helpers and
// planners (VERB_RULES, matchVerbRule, routeKey, ...) are exported from
// '@sysmara/core/model' only.
export { CAPABILITY_OPERATIONS, resolveCapability } from './model/index.js';
export type { ResolvedCapability, CapabilityAssociation, SemanticsOrigin, SemanticsSource } from './model/index.js';

// Database — adapter interface, registry, and shared types
export { registerAdapter, getAdapter, listAdapters } from './database/index.js';
export type {
  DatabaseProvider,
  AdapterName,
  DatabaseAdapterConfig,
  DatabaseAdapter,
  ColumnType,
  ConstraintType,
  ConstraintDefinition,
  ColumnDefinition,
  TableDefinition,
  IndexDefinition,
  MigrationAction,
  MigrationStep,
  DatabaseStatus,
} from './database/index.js';

// Flow Execution Engine — saga compensation, retry, and AI-readable execution log
export {
  FlowExecutor,
  FlowExecutionLog,
  evaluateCondition,
} from './flow/index.js';
export type {
  CapabilityHandler,
  FlowExecutorConfig,
  FlowStatus,
  StepStatus,
  FlowContext,
  FlowError,
  StepExecutionRecord,
  FlowExecutionRecord,
  FlowSummary,
  FlowValidationResult,
  FlowLogSummary,
} from './flow/index.js';

// SysMARA ORM — AI-first database layer
export {
  SysmaraORM,
  SysmaraRepository,
  CapabilityQueryBuilder,
  normalizeOrderDirection,
  OperationLog,
  DEFAULT_OPERATION_LOG_MAX_ENTRIES,
  MigrationEngine,
  generateSysmaraSchema,
  prismaAdapter,
  drizzleAdapter,
  typeormAdapter,
  sysmaraOrmAdapter,
  createSysmaraOrmAdapter,
  createDriver,
  createInMemoryDriver,
  resolveSqliteConnection,
} from './database/index.js';
export type {
  OperationLogEntry,
  OperationLogOptions,
  SysmaraORMOptions,
  BuiltQuery,
  QueryOperation,
  OrderDirection,
  SysmaraMigrationStep,
  MigrationPlan,
  DatabaseDriver,
  QueryResult,
  Row,
} from './database/index.js';
