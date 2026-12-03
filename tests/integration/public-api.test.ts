/**
 * @module tests/integration/public-api
 * Pins the stable public API of `@sysmara/core` (the package root) and the
 * subpath exports. Adding a root export is a deliberate API decision: update
 * the list below and the README's stable-API section together. Everything
 * generated code imports from `@sysmara/core` must stay at the root.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as root from '../../src/index.js';
import * as runtime from '../../src/runtime/index.js';
import * as model from '../../src/model/index.js';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import { sysmaraOrmAdapter } from '../../src/database/adapters/sysmara-orm/adapter.js';
import { syntheticSpecs } from '../helpers/synthetic-specs.js';

/** The root value exports, sorted. */
const ROOT_VALUES = [
  'BadRequestError', 'CAPABILITY_OPERATIONS', 'CapabilityQueryBuilder', 'ConfigError', 'ConflictError',
  'DEFAULT_MAX_BODY_SIZE', 'DEFAULT_OPERATION_LOG_MAX_ENTRIES', 'FlowExecutionLog', 'FlowExecutor', 'ForbiddenError',
  'InvariantViolationError', 'Logger', 'MigrationEngine', 'NotFoundError', 'NotImplementedError', 'OperationLog',
  'PayloadTooLargeError', 'Router', 'SysmaraError', 'SysmaraORM', 'SysmaraRepository', 'SysmaraServer', 'ValidationError',
  'affectedItemSchema', 'analyzeImpact', 'authorizeOptionalRecord', 'authorizeRecord', 'buildSystemGraph', 'buildSystemMap',
  'buildWiring', 'capabilityChangeSchema', 'capabilityOperationSchema', 'capabilityRouteSchema', 'capabilitySpecSchema',
  'capabilityTransitionSchema', 'capabilityWiring', 'changePlanSchema', 'changePlanSummarySchema', 'checkBoundaryViolations',
  'checkInvariants', 'compileCapabilities', 'compileWiring', 'constraintKind', 'constraintViolationError', 'createDriver',
  'createEmptyPlan', 'createInMemoryDriver', 'createSysmaraOrmAdapter', 'createWiredHandler', 'crossValidate',
  'detectModuleCycles', 'drizzleAdapter', 'enforcePolicies', 'entitySpecSchema', 'evaluateCondition', 'flowSpecSchema',
  'formatDiagnosticsJSON', 'formatDiagnosticsTerminal', 'formatImpactJSON', 'formatImpactTerminal', 'generateChangePlan',
  'generateSysmaraSchema', 'getAdapter', 'glossaryTermSchema', 'headerActorExtractor', 'invariantSpecSchema', 'listAdapters',
  'loadConfig', 'moduleSpecSchema', 'normalizeOrderDirection', 'parseListQuery', 'parseSpecDirectory', 'pickAssociationInput',
  'pickWritableInput', 'policyContextFor', 'policyPermits', 'policySpecSchema', 'prismaAdapter', 'projectOutput',
  'registerAdapter', 'registerWiredHandlers', 'renderChangePlanJSON', 'renderChangePlanMarkdown', 'renderChangePlanTerminal',
  'resolveCapability', 'resolveConfig', 'resolveDissociationId', 'resolveInvariantsForCapability', 'resolveInvariantsForEntity',
  'resolveSqliteConnection', 'riskLevelSchema', 'runDiagnostics', 'safeEditZoneSpecSchema', 'scaffoldSpecs', 'specErrorMap',
  'sysmaraOrmAdapter', 'transitionUpdate', 'typeormAdapter', 'undeclaredPolicy', 'validateCapabilityBoundaries',
  'validateEditZones', 'validateInvariantSpecs', 'validateModuleBoundaries', 'validateRequiredInputs',
];

/** Former root exports that moved to a subpath in 0.9.0, by subpath. */
const MOVED = {
  runtime: [
    'policyConditionsMatch', 'policiesForCapability', 'targetRecordId', 'associationRecordId', 'targetsExistingRecord',
    'conditionResourcePaths', 'createCapabilityHandler', 'registerCapabilityRoutes', 'createDefaults', 'defaultForField',
    'requiredInputNames', 'parsePaginationParam', 'capabilityWritePlan', 'associationWritePlan', 'outputProjection',
    'listQueryPlan', 'requireObjectBody', 'checkFieldValue', 'DEFAULT_LIST_LIMIT', 'DEFAULT_MAX_LIMIT',
  ],
  model: [
    'VERB_RULES', 'DEFAULT_TRANSITION_FIELD', 'matchVerbRule', 'pluralizeResource', 'resourceBasePath', 'resolveAssociation',
    'resolveIdParam', 'routeParams', 'sqlOperationOf', 'hasTransitionTarget', 'routeKey', 'normalizeRoutePath',
    'createDefaults', 'defaultForField', 'requiredInputNames', 'capabilityWritePlan', 'associationWritePlan',
    'outputProjection', 'listQueryPlan', 'policiesForCapability', 'targetsExistingRecord', 'conditionResourcePaths',
  ],
} as const;

describe('public API', () => {
  it('the package root exports exactly the stable set', () => {
    expect(Object.keys(root).sort()).toEqual([...ROOT_VALUES].sort());
  });

  it('moved names are exported from their subpath and no longer from the root', () => {
    for (const name of MOVED.runtime) {
      expect(Object.hasOwn(runtime, name), `runtime.${name}`).toBe(true);
      expect(Object.hasOwn(root, name), `root.${name}`).toBe(false);
    }
    for (const name of MOVED.model) {
      expect(Object.hasOwn(model, name), `model.${name}`).toBe(true);
      expect(Object.hasOwn(root, name), `root.${name}`).toBe(false);
    }
  });

  it('package.json exports a ./model subpath next to ./runtime', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as {
      exports: Record<string, { types: string; import: string }>;
    };
    expect(Object.keys(manifest.exports)).toEqual(['.', './runtime', './spec', './graph', './compiler', './diagnostics', './model']);
    expect(manifest.exports['./model']).toEqual({ types: './dist/model/index.d.ts', import: './dist/model/index.js' });
  });

  it('every value generated code imports from @sysmara/core is a root export', () => {
    const specs = syntheticSpecs(2);
    const sources = [
      ...compileCapabilities(specs).files.map((f) => f.content),
      ...scaffoldSpecs(specs, { implement: true, version: '0.0.0' }).files.map((f) => f.content),
      ...scaffoldSpecs(specs, { implement: false, version: '0.0.0' }).files.map((f) => f.content),
      generateServerEntry(specs, { db: 'sqlite', version: '0.0.0' }).content,
      ...specs.capabilities.flatMap((c) => sysmaraOrmAdapter.generateRepository(c).map((f) => f.content)),
    ];
    const imported = new Set<string>();
    for (const source of sources) {
      for (const match of source.matchAll(/import (type )?\{([^}]*)\} from '@sysmara\/core'/g)) {
        if (match[1] !== undefined) continue; // type-only imports are checked by the generated-app typecheck
        for (const part of (match[2] ?? '').split(',')) {
          const name = part.trim().split(/\s+as\s+/)[0] ?? '';
          if (name !== '') imported.add(name);
        }
      }
    }
    expect(imported.size).toBeGreaterThan(10);
    for (const name of imported) {
      expect(Object.hasOwn(root, name), name).toBe(true);
    }
  });
});
