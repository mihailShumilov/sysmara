/**
 * @module scaffold/capability-operations
 * Per-operation handler-body emitters for implement-mode capability handlers
 * ({@link generateCapabilityImpl} in `./generators-impl`). One entry per
 * {@link CapabilityOperation}; the record type makes the table exhaustive.
 */

import type { CapabilityOperation, CapabilityTransition } from '../types/index.js';
import type { AssociationWritePlan, ListQueryPlan, WritePlan } from '../model/capability-plans.js';
import { toPascalCase, tsPropertyKey, tsStringLiteral } from '../shared/naming.js';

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
  /** Query parameters a list accepts (see `listQueryPlan`). */
  listPlan: ListQueryPlan;
  /** Fields responses are limited to (see `outputProjection`), or `null` for whole records. */
  outputFields: string[] | null;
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

/** Operations with an emitter (all of them; `custom` emits a 501 TODO stub). */
export type EmittedOperation = CapabilityOperation;

/** `expr` limited to the declared output fields (as in sysmara start), or `expr` itself. */
function projected(c: HandlerBodyContext, expr: string): string {
  return c.outputFields === null ? expr : `projectOutput(${expr}, ${JSON.stringify(c.outputFields)})`;
}

/** `projectOutput` when the handler projects its response. */
function projectionImports(c: HandlerBodyContext): string[] {
  return c.outputFields === null ? [] : ['projectOutput'];
}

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
    imports: (c) => [
      ...(c.requiredInputs.length > 0 ? ['validateRequiredInputs', 'pickWritableInput'] : ['pickWritableInput']),
      ...projectionImports(c),
    ],
    body: (c) => `${c.policyCode}${requiredInputsCode(c.requiredInputs)}  // Other required ${c.primaryEntity} fields the request omits get their spec defaults (as in sysmara start)
  const defaults: Record<string, unknown> = ${JSON.stringify(c.createDefaults)};
  // Only declared capability inputs are written; keys unknown to the entity and the capability are a 400
  const data = { ...defaults, ...pickWritableInput(input, ${JSON.stringify(c.createPlan)}) };

  // Create ${c.primaryEntity} using ORM repository
  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  const result = await repo.create(data as unknown as Partial<${c.entityPascal}>);
${c.invariantCode}
  return ${projected(c, 'result')} as unknown as ${c.pascal}Output;`,
  },

  read: {
    authorize: 'authorizeRecord',
    imports: projectionImports,
    body: (c) => `  // Find ${c.primaryEntity} by ID; policies are enforced against the loaded record (403 before 400/404)
  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  const { record: result } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  return ${projected(c, 'result')} as unknown as ${c.pascal}Output;`,
  },

  list: {
    imports: (c) => ['parseListQuery', ...projectionImports(c)],
    body: (c) => `${c.policyCode}  // List ${c.primaryEntity} records (use query params for GET requests)
  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  // Same query parsing (filters on declared inputs only, pagination, ordering, 400 details) as sysmara start
  const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, ${JSON.stringify(c.listPlan)});
  const results = await repo.findMany(filters as Partial<${c.entityPascal}> | undefined, { limit, offset, orderBy, orderDir });

  return { items: ${projected(c, 'results')}, count: results.length, limit, offset } as unknown as ${c.pascal}Output;`,
  },

  update: {
    authorize: 'authorizeRecord',
    imports: (c) => ['pickWritableInput', ...projectionImports(c)],
    body: (c) => `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Update ${c.primaryEntity}: only declared inputs (never id) are written, as in sysmara start
  const data = pickWritableInput(ctx.body, ${JSON.stringify(c.updatePlan)});
  const result = await repo.update(id, data as Partial<${c.entityPascal}>);
${c.invariantCode}
  return ${projected(c, 'result')} as unknown as ${c.pascal}Output;`,
  },

  delete: {
    authorize: 'authorizeRecord',
    body: (c) => `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Delete ${c.primaryEntity}
  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`,
  },

  transition: {
    authorize: 'authorizeRecord',
    imports: projectionImports,
    body: (c) => {
      const transitionField = c.transition?.field ?? 'status';
      const targetStatus = c.transition?.to ?? 'updated';
      return `${c.targetComment}  const repo = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  const { id } = await ${c.authorizeCall('authorizeRecord', 'repo')};

  // Status transition: set ${c.primaryEntity}.${transitionField} to '${targetStatus}'
  const result = await repo.update(id, { ${tsPropertyKey(transitionField)}: ${JSON.stringify(targetStatus)} } as unknown as Partial<${c.entityPascal}>);
${c.invariantCode}
  return ${projected(c, 'result')} as unknown as ${c.pascal}Output;`;
    },
  },

  // For operations like tag_post — create an association record
  associate: {
    authorize: 'authorizeOptionalRecord',
    imports: (c) => ['pickAssociationInput', ...projectionImports(c)],
    body: (c) => {
      const assocPascal = toPascalCase(c.associationEntity);
      return `${c.targetComment}  const target = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  await ${c.authorizeCall('authorizeOptionalRecord', 'target')};

  // Create association record in ${c.associationEntity}: only declared inputs are written and
  // the owner foreign key comes from the route :id, never the body (as in sysmara start)
  const data = pickAssociationInput(ctx, ${JSON.stringify(c.associationPlan)});
  const repo = orm.repository<${assocPascal}>(${tsStringLiteral(c.associationEntity)}, ${tsStringLiteral(c.capabilityName)});
  const result = await repo.create(data as unknown as Partial<${assocPascal}>);

  return ${projected(c, 'result')} as unknown as ${c.pascal}Output;`;
    },
  },

  dissociate: {
    authorize: 'authorizeOptionalRecord',
    imports: ['resolveDissociationId'],
    body: (c) => {
      const assocPascal = toPascalCase(c.associationEntity);
      return `${c.targetComment}  const target = orm.repository<${c.entityPascal}>(${tsStringLiteral(c.primaryEntity)}, ${tsStringLiteral(c.capabilityName)});
  await ${c.authorizeCall('authorizeOptionalRecord', 'target')};

  // Remove association record from ${c.associationEntity} named by the body id; it must
  // belong to the :id ${c.primaryEntity} (else 404), exactly as in sysmara start
  const repo = orm.repository<${assocPascal}>(${tsStringLiteral(c.associationEntity)}, ${tsStringLiteral(c.capabilityName)});
  const id = await resolveDissociationId(ctx, ${JSON.stringify(c.associationPlan)}, (recordId) => repo.findById(recordId));
  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`;
    },
  },

  // No verb rule and no declared operation: no generic behaviour to generate
  custom: {
    imports: ['NotImplementedError'],
    body: (c) => `  // TODO: implement ${c.capabilityName}. A custom capability has no generic behaviour, so until
  // this handler is written it answers 501 NOT_IMPLEMENTED, exactly as sysmara start does.
  // Enforce its policies (enforcePolicies) and limit the response to its declared outputs.
  void input;
  void orm;
  throw new NotImplementedError(${JSON.stringify(c.capabilityName)});`,
  },
};
