/**
 * @module scaffold/capability-operations
 * Per-operation handler-body emitters for implement-mode capability handlers
 * ({@link generateCapabilityImpl} in `./generators-impl`). One entry per
 * {@link CapabilityOperation}; the record type makes the table exhaustive.
 *
 * Bodies contain no spec data: every route, policy, plan, default and
 * projection is read from the capability's generated wiring
 * (`app/generated/wiring/capabilities/<name>.ts`, imported as `wiring`), so a
 * spec change takes effect on the next `sysmara build` without editing the
 * handler. The body shape depends only on the operation.
 */

import type { CapabilityOperation } from '../types/index.js';

/** Everything an emitter needs to render a handler body. */
export interface HandlerBodyContext {
  capabilityName: string;
  /** PascalCase capability name (prefix of the generated Input/Output types). */
  pascal: string;
  /** The record type of the target entity (the owner for associations). */
  entityType: string;
  /** The record type of the link entity associate/dissociate write. */
  linkType: string;
}

/**
 * How one operation kind is emitted.
 *
 * Response bodies match the auto-wired handlers in `runtime/auto-handlers.ts`
 * (e.g. delete and dissociate both return `{ success: true, deleted: <id> }`).
 */
export interface OperationEmitter {
  /** `@sysmara/core` value imports the body needs, in import order. */
  imports: readonly string[];
  /** Whether the body calls `checkInvariants` (imported from the generated invariant registry). */
  checksInvariants?: boolean;
  body(ctx: HandlerBodyContext): string;
}

/** Operations with an emitter (all of them; `custom` emits a 501 TODO stub). */
export type EmittedOperation = CapabilityOperation;

/** The repository of the target entity, as every body declares it. */
function targetRepo(c: HandlerBodyContext, name = 'repo'): string {
  return `  const ${name} = orm.repository<${c.entityType}>(wiring.entity, wiring.capability);`;
}

/** The repository of the link entity (associate/dissociate). */
function linkRepo(c: HandlerBodyContext): string {
  return `  const repo = orm.repository<${c.linkType}>(wiring.linkEntity, wiring.capability);`;
}

const POLICIES_UP_FRONT = `  // Policies from the specs (wiring.policies): a matching deny or no matching allow is a 403
  enforcePolicies(wiring.policies, ctx.actor, policyContextFor(ctx));
`;

const TARGET_COMMENT = `  // Load the target record and enforce wiring.policies against it (403 before 400/404)
`;

/** Checks `candidate` against `wiring.invariants` before the write. */
function invariantCheck(candidate: string): string {
  return `  // Invariants of the record (wiring.invariants, by name), checked before anything is written (422)
  checkInvariants(wiring.invariants, ${candidate});
`;
}

/** `expr` limited to the declared output fields (`null` in the wiring keeps whole records). */
function projected(expr: string): string {
  return `projectOutput(${expr}, wiring.outputFields)`;
}

/** Handler-body emitters keyed by operation. */
export const OPERATION_EMITTERS: Readonly<Record<EmittedOperation, OperationEmitter>> = {
  create: {
    imports: ['enforcePolicies', 'policyContextFor', 'validateRequiredInputs', 'pickWritableInput', 'projectOutput'],
    checksInvariants: true,
    body: (c) => `${POLICIES_UP_FRONT}
  // A request that omits a required input is a 400, exactly as in sysmara start
  validateRequiredInputs(wiring.requiredInputs, input);

  // Required entity fields the request omits get their spec defaults; only declared
  // capability inputs are written, and keys unknown to the entity and the capability are a 400
  const data = { ...wiring.createDefaults, ...pickWritableInput(input, wiring.createPlan) };
${invariantCheck('data')}
${targetRepo(c)}
  const result = await repo.create(data as unknown as Partial<${c.entityType}>);

  return ${projected('result')} as unknown as ${c.pascal}Output;`,
  },

  read: {
    imports: ['authorizeRecord', 'projectOutput'],
    body: (c) => `${TARGET_COMMENT}${targetRepo(c)}
  const { record: result } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

  return ${projected('result')} as unknown as ${c.pascal}Output;`,
  },

  list: {
    imports: ['enforcePolicies', 'policyContextFor', 'parseListQuery', 'projectOutput'],
    body: (c) => `${POLICIES_UP_FRONT}
${targetRepo(c)}
  // Filters (declared inputs only), pagination and ordering, parsed as in sysmara start
  const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, wiring.listPlan);
  const results = await repo.findMany(filters as Partial<${c.entityType}> | undefined, { limit, offset, orderBy, orderDir });

  return { items: ${projected('results')}, count: results.length, limit, offset } as unknown as ${c.pascal}Output;`,
  },

  update: {
    imports: ['authorizeRecord', 'pickWritableInput', 'projectOutput'],
    checksInvariants: true,
    body: (c) => `${TARGET_COMMENT}${targetRepo(c)}
  const { id, record } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

  // Only declared inputs (never id) are written, as in sysmara start
  const data = pickWritableInput(ctx.body, wiring.updatePlan);
${invariantCheck('{ ...record, ...data }')}
  const result = await repo.update(id, data as Partial<${c.entityType}>);

  return ${projected('result')} as unknown as ${c.pascal}Output;`,
  },

  delete: {
    imports: ['authorizeRecord'],
    body: (c) => `${TARGET_COMMENT}${targetRepo(c)}
  const { id } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`,
  },

  transition: {
    imports: ['authorizeRecord', 'transitionUpdate', 'projectOutput'],
    checksInvariants: true,
    body: (c) => `${TARGET_COMMENT}${targetRepo(c)}
  const { id, record } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

  // Set only the transitioned field (wiring.transition); other body fields are ignored
  const data = transitionUpdate(wiring);
${invariantCheck('{ ...record, ...data }')}
  const result = await repo.update(id, data as Partial<${c.entityType}>);

  return ${projected('result')} as unknown as ${c.pascal}Output;`,
  },

  // E.g. tag_post: create a row of the link entity for the :id owner
  associate: {
    imports: ['authorizeOptionalRecord', 'pickAssociationInput', 'projectOutput'],
    checksInvariants: true,
    body: (c) => `${TARGET_COMMENT}${targetRepo(c, 'target')}
  await authorizeOptionalRecord(wiring.policies, ctx, (recordId) => target.findById(recordId), wiring);

  // Only declared inputs are written; the owner foreign key comes from the route :id,
  // never the body (as in sysmara start)
  const data = pickAssociationInput(ctx, wiring.associationPlan);
${invariantCheck('data')}
${linkRepo(c)}
  const result = await repo.create(data as unknown as Partial<${c.linkType}>);

  return ${projected('result')} as unknown as ${c.pascal}Output;`,
  },

  dissociate: {
    imports: ['authorizeOptionalRecord', 'resolveDissociationId'],
    body: (c) => `${TARGET_COMMENT}${targetRepo(c, 'target')}
  await authorizeOptionalRecord(wiring.policies, ctx, (recordId) => target.findById(recordId), wiring);

  // Remove the link row named by the body id; it must belong to the :id owner (else 404),
  // exactly as in sysmara start
${linkRepo(c)}
  const id = await resolveDissociationId(ctx, wiring.associationPlan, (recordId) => repo.findById(recordId));
  await repo.delete(id);

  return { success: true, deleted: id } as unknown as ${c.pascal}Output;`,
  },

  // No verb rule and no declared operation: no generic behaviour to generate
  custom: {
    imports: ['NotImplementedError'],
    body: (c) => `  // TODO: implement ${c.capabilityName}. A custom capability has no generic behaviour, so until
  // this handler is written it answers 501 NOT_IMPLEMENTED, exactly as sysmara start does.
  // Enforce its policies (enforcePolicies(wiring.policies, ...)) and limit the response to
  // its declared outputs (projectOutput(result, wiring.outputFields)).
  void input;
  void orm;
  throw new NotImplementedError(wiring.capability);`,
  },
};
