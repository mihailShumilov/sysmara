/**
 * @module scaffold/capability-operations
 * Per-operation handler-body emitters for implement-mode capability handlers
 * ({@link generateCapabilityImpl} in `./generators-impl`). One entry per
 * {@link CapabilityOperation}; the record type makes the table exhaustive.
 */

import type { CapabilityOperation, CapabilityTransition } from '../types/index.js';
import type { AssociationWritePlan, WritePlan } from '../runtime/auto-handlers.js';
import { toPascalCase, tsPropertyKey } from '../shared/naming.js';

/** Runtime helpers that load the target record and enforce policies against it. */
export type AuthorizeHelper = 'authorizeRecord' | 'authorizeOptionalRecord';

/** Everything an emitter needs to render a handler body. */
export interface HandlerBodyContext {
  capabilityName: string;
  /** PascalCase capability name (prefix of the generated Input/Output types). */
  pascal: string;
  /** The entity the handler targets (the owner for associations). */
  primaryEntity: string;
  entityPascal: string;
  /** The entity whose rows associate/dissociate write (the link entity). */
  associationEntity: string;
  /** Up-front `enforcePolicies(...)` call, or '' when the capability has no policies. */
  policyCode: string;
  /** Invariant checks for writes, or ''. */
  invariantCode: string;
  /** Create defaults for required entity fields (see `createDefaults` in runtime/auto-handlers). */
  createDefaults: Record<string, unknown>;
  /** Names of the capability's required inputs (checked by `validateRequiredInputs` on create). */
  requiredInputs: readonly string[];
  /** Fields a create may write (see `capabilityWritePlan` in runtime/auto-handlers). */
  createPlan: WritePlan;
  /** Fields an update may write (never `id`). */
  updatePlan: WritePlan;
  /** Fields an associate may write into the link entity (see `associationWritePlan`). */
  associationPlan: AssociationWritePlan;
  /** Comment line preceding record-targeting bodies. */
  targetComment: string;
  transition?: CapabilityTransition;
  /** Renders the `authorize*(...)` call against the repository in `repoVar`. */
  authorizeCall(fn: AuthorizeHelper, repoVar: string): string;
}

/**
 * How one operation kind is emitted.
 *
 * Response bodies match the auto-wired handlers in `runtime/auto-handlers.ts`
 * (e.g. delete and dissociate both return `{ success: true, deleted: <id> }`).
 */
export interface OperationEmitter {
  /** Authorization helper the body calls; when absent, policies are enforced up front via `policyCode`. */
  authorize?: AuthorizeHelper;
  /** Extra `@sysmara/core` value imports the body needs, in import order. */
  imports?: readonly string[] | ((ctx: HandlerBodyContext) => readonly string[]);
  body(ctx: HandlerBodyContext): string;
}

/** Operations that have generated behaviour (`custom` is scaffolded as `read`). */
export type EmittedOperation = Exclude<CapabilityOperation, 'custom'>;

/**
 * The required-input check a create body starts with (after policies, so a
 * 403 wins over a 400), or '' when the capability has no required inputs.
 */
function requiredInputsCode(required: readonly string[]): string {
  if (required.length === 0) return '';
  const names = required.map((name) => JSON.stringify(name)).join(', ');
  return `  // Reject a request that omits a required input (400), exactly as sysmara start does
  validateRequiredInputs([${names}], input);

`;
}

/** Handler-body emitters keyed by operation. */
export const OPERATION_EMITTERS: Readonly<Record<EmittedOperation, OperationEmitter>> = {
  create: {
    imports: (c) => (c.requiredInputs.length > 0 ? ['validateRequiredInputs', 'pickWritableInput'] : ['pickWritableInput']),
    body: (c) => `${c.policyCode}${requiredInputsCode(c.requiredInputs)}  // Other required ${c.primaryEntity} fields the request omits get their spec defaults (as in sysmara start)
  const defaults: Record<string, unknown> = ${JSON.stringify(c.createDefaults)};
  // Only declared capability inputs are written; keys unknown to the entity and the capability are a 400
  const data = { ...defaults, ...pickWritableInput(input, ${JSON.stringify(c.createPlan)}) };

  // Create ${c.primaryEntity} using ORM repository
  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const result = await repo.create(data as unknown as Partial<${c.entityPascal}>);
${c.invariantCode}
  return result as unknown as ${c.pascal}Output;`,
  },

  read: {
    authorize: 'authorizeRecord',
    body: (c) => `  // Find ${c.primaryEntity} by ID; policies are enforced against the loaded record (403 before 400/404)
  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const { record: result } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  return result as unknown as ${c.pascal}Output;`,
  },

  list: {
    imports: ['parsePaginationParam'],
    body: (c) => `${c.policyCode}  // List ${c.primaryEntity} records (use query params for GET requests)
  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const { limit: limitStr, offset: offsetStr, order_by, order_dir, ...filterParams } = ctx.query as Record<string, string>;
  const filters = filterParams as unknown as Partial<${c.entityPascal}>;
  const hasFilters = Object.keys(filters).length > 0;
  // Same pagination parsing (and 400 details) as sysmara start
  const limit = parsePaginationParam(limitStr, 'limit', 50);
  const offset = parsePaginationParam(offsetStr, 'offset', 0);
  const results = await repo.findMany(hasFilters ? filters : undefined, { limit, offset, orderBy: order_by, orderDir: order_dir as 'ASC' | 'DESC' | undefined });

  return { items: results, count: results.length, limit, offset } as unknown as ${c.pascal}Output;`,
  },

  update: {
    authorize: 'authorizeRecord',
    imports: ['pickWritableInput'],
    body: (c) => `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Update ${c.primaryEntity}: only declared inputs (never id) are written, as in sysmara start
  const data = pickWritableInput(ctx.body, ${JSON.stringify(c.updatePlan)});
  const result = await repo.update(id, data as Partial<${c.entityPascal}>);
${c.invariantCode}
  return result as unknown as ${c.pascal}Output;`,
  },

  delete: {
    authorize: 'authorizeRecord',
    body: (c) => `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Delete ${c.primaryEntity}
  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`,
  },

  transition: {
    authorize: 'authorizeRecord',
    body: (c) => {
      const transitionField = c.transition?.field ?? 'status';
      const targetStatus = c.transition?.to ?? 'updated';
      return `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Status transition: set ${c.primaryEntity}.${transitionField} to '${targetStatus}'
  const result = await repo.update(id, { ${tsPropertyKey(transitionField)}: ${JSON.stringify(targetStatus)} } as unknown as Partial<${c.entityPascal}>);
${c.invariantCode}
  return result as unknown as ${c.pascal}Output;`;
    },
  },

  // For operations like tag_post — create an association record
  associate: {
    authorize: 'authorizeOptionalRecord',
    imports: ['pickAssociationInput'],
    body: (c) => {
      const assocPascal = toPascalCase(c.associationEntity);
      return `${c.targetComment}  const target = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  await ${c.authorizeCall('authorizeOptionalRecord', 'target')};

  // Create association record in ${c.associationEntity}: only declared inputs are written and
  // the owner foreign key comes from the route :id, never the body (as in sysmara start)
  const data = pickAssociationInput(ctx, ${JSON.stringify(c.associationPlan)});
  const repo = orm.repository<${assocPascal}>('${c.associationEntity}', '${c.capabilityName}');
  const result = await repo.create(data as unknown as Partial<${assocPascal}>);

  return result as unknown as ${c.pascal}Output;`;
    },
  },

  dissociate: {
    authorize: 'authorizeOptionalRecord',
    imports: ['resolveDissociationId'],
    body: (c) => {
      const assocPascal = toPascalCase(c.associationEntity);
      return `${c.targetComment}  const target = orm.repository<${c.entityPascal}>('${c.primaryEntity}', '${c.capabilityName}');
  await ${c.authorizeCall('authorizeOptionalRecord', 'target')};

  // Remove association record from ${c.associationEntity} named by the body id; it must
  // belong to the :id ${c.primaryEntity} (else 404), exactly as in sysmara start
  const repo = orm.repository<${assocPascal}>('${c.associationEntity}', '${c.capabilityName}');
  const id = await resolveDissociationId(ctx, ${JSON.stringify(c.associationPlan)}, (recordId) => repo.findById(recordId));
  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`;
    },
  },
};
