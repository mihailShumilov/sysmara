/**
 * @module spec
 *
 * Public API for Sysmara specification parsing and validation.
 * Re-exports Zod validation schemas, the YAML parser, and the cross-validator.
 */

export {
  fieldConstraintSchema,
  entityFieldSchema,
  entitySpecSchema,
  capabilityFieldSchema,
  capabilitySpecSchema,
  capabilityOperationSchema,
  capabilityRouteSchema,
  capabilityTransitionSchema,
  policyConditionSchema,
  policySpecSchema,
  invariantSpecSchema,
  moduleSpecSchema,
  flowStepSchema,
  flowSpecSchema,
  editZoneSchema,
  safeEditZoneSpecSchema,
  glossaryTermSchema,
  systemSpecsSchema,
  diagnosticSeveritySchema,
  diagnosticSchema,
  diagnosticsReportSchema,
  graphNodeTypeSchema,
  graphNodeSchema,
  graphEdgeTypeSchema,
  graphEdgeSchema,
  systemGraphSchema,
  systemMapModuleSchema,
  systemMapCapabilitySchema,
  systemMapSchema,
  impactSurfaceSchema,
  routeSpecSchema,
  actorContextSchema,
  handlerContextSchema,
  sysmaraConfigSchema,
  databaseConfigSchema,
  generatedFileEntrySchema,
  generatedManifestSchema,
  entitiesFileSchema,
  capabilitiesFileSchema,
  policiesFileSchema,
  invariantsFileSchema,
  modulesFileSchema,
  flowsFileSchema,
  safeEditZonesFileSchema,
  glossaryFileSchema,
} from './schemas.js';

export { parseSpecDirectory, parseSpecFile } from './parser.js';

export { specErrorMap } from './zod-messages.js';

export { crossValidate } from './validator.js';
