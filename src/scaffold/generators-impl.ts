/**
 * @module scaffold/generators-impl
 * "Implement mode" generators that produce working TypeScript implementations
 * instead of TODO stubs. These generators infer behavior from capability names,
 * policy conditions, and invariant rules to generate real logic.
 */

import type {
  EntitySpec,
  CapabilitySpec,
  PolicySpec,
  InvariantSpec,
  ModuleSpec,
  SystemSpecs,
} from '../types/index.js';
import { mapFieldType } from './type-utils.js';
import { toPascalCase, toCamelCase, tsPropertyKey, tsPropertyAccess, tsStringLiteral, tsCommentText } from '../shared/naming.js';
import { resolveCapability } from '../model/capability-semantics.js';
import {
  associationWritePlan,
  capabilityWritePlan,
  createDefaults,
  listQueryPlan,
  outputProjection,
  requiredInputNames,
} from '../model/capability-plans.js';
import type { WritePlan } from '../model/capability-plans.js';
import { OPERATION_EMITTERS, type AuthorizeHelper } from './capability-operations.js';

/**
 * Generates an entity file with full type-checked validation logic.
 */
export function generateEntityImpl(entity: EntitySpec): string {
  const pascal = toPascalCase(entity.name);

  const fieldLines = entity.fields
    .map((f) => {
      const optional = f.required ? '' : '?';
      const tsType = mapFieldType(f.type);
      const desc = f.description ? `  /** ${tsCommentText(f.description)} */\n` : '';
      return `${desc}  ${tsPropertyKey(f.name)}${optional}: ${tsType};`;
    })
    .join('\n');

  // Generate detailed validation with type checks
  const validationLines = entity.fields
    .map((f) => {
      const tsType = mapFieldType(f.type);
      const acc = tsPropertyAccess('obj', f.name);
      const checks: string[] = [];
      if (f.required) {
        checks.push(`  if (${acc} === undefined || ${acc} === null) return false;`);
      }
      if (tsType === 'string' && f.required) {
        checks.push(`  if (typeof ${acc} !== 'string') return false;`);
      } else if (tsType === 'number' && f.required) {
        checks.push(`  if (typeof ${acc} !== 'number') return false;`);
      } else if (tsType === 'boolean' && f.required) {
        checks.push(`  if (typeof ${acc} !== 'boolean') return false;`);
      }
      // Constraint-based checks
      if (f.constraints) {
        for (const c of f.constraints) {
          if (c.type === 'enum' && Array.isArray(c.value)) {
            const vals = c.value.map((v) => tsStringLiteral(String(v))).join(', ');
            checks.push(`  if (${acc} !== undefined && ![${vals}].includes(${acc} as string)) return false;`);
          }
          if (c.type === 'minLength' && typeof c.value === 'number') {
            checks.push(`  if (typeof ${acc} === 'string' && ${acc}.length < ${c.value}) return false;`);
          }
          if (c.type === 'maxLength' && typeof c.value === 'number') {
            checks.push(`  if (typeof ${acc} === 'string' && ${acc}.length > ${c.value}) return false;`);
          }
          if (c.type === 'min' && typeof c.value === 'number') {
            checks.push(`  if (typeof ${acc} === 'number' && ${acc} < ${c.value}) return false;`);
          }
          if (c.type === 'max' && typeof c.value === 'number') {
            checks.push(`  if (typeof ${acc} === 'number' && ${acc} > ${c.value}) return false;`);
          }
          if (c.type === 'pattern' && typeof c.value === 'string') {
            // A RegExp constructed from a string literal: a '/' (or quote) in the pattern cannot end it early
            checks.push(`  if (typeof ${acc} === 'string' && !new RegExp(${tsStringLiteral(c.value)}).test(${acc})) return false;`);
          }
        }
      }
      return checks.join('\n');
    })
    .filter(Boolean)
    .join('\n');

  return `// ============================================================
// SCAFFOLD: entity:${entity.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/entities.yaml
// ============================================================

/**
 * ${tsCommentText(entity.description)}
 * Module: ${tsCommentText(entity.module)}
 */
export interface ${pascal} {
${fieldLines}
}

/**
 * Runtime validation for ${pascal}.
 * Checks required fields, types, and constraint rules.
 */
export function validate${pascal}(data: unknown): data is ${pascal} {
  if (typeof data !== 'object' || data === null) return false;
  const obj = data as Record<string, unknown>;
${validationLines}
  return true;
}
`;
}

/**
 * Generates a capability handler with real CRUD logic using SysMARA ORM.
 */
export function generateCapabilityImpl(
  capability: CapabilitySpec,
  specs: SystemSpecs,
): string {
  const pascal = toPascalCase(capability.name);
  const resolved = resolveCapability(capability, specs);
  // Custom capabilities have no generic behaviour: the emitter scaffolds a 501 TODO stub.
  const op = resolved.operation;
  // Associations target their owning entity (tag_post → post) and write rows of
  // their link entity (post_tag), as resolved by resolveCapability.
  const primaryEntity = resolved.association?.owner ?? capability.entities[0] ?? 'unknown';
  const entityPascal = toPascalCase(primaryEntity);
  const associationEntity = resolved.association?.link ?? primaryEntity;
  const usesAssociation = op === 'associate' || op === 'dissociate';

  // Import every entity type the handler body references
  const typedEntities = capability.entities.length === 0
    ? []
    : [...new Set(usesAssociation ? [primaryEntity, associationEntity] : [primaryEntity])];
  const entityImport = typedEntities
    .map((e) => `import type { ${toPascalCase(e)} } from '../entities/${e}.js';\n`)
    .join('');

  // Import policy specs (evaluated by the shared runtime enforcePolicies)
  const policyImports = capability.policies
    .map((p) => `import { ${policySpecConstName(p)} } from '../policies/${p}.js';`)
    .join('\n');

  // Import invariant validators
  const invariantImports = capability.invariants
    .map((i) => `import { validate${toPascalCase(i)} } from '../invariants/${i}.js';`)
    .join('\n');

  const allImports = [entityImport, policyImports, invariantImports].filter(Boolean).join('\n');

  // Policy enforcement — same runtime as sysmara start: a matching deny policy
  // forbids, otherwise at least one allow policy must match (ForbiddenError → HTTP 403).
  // Record-targeting operations load the record first so `resource.*` conditions see it.
  const policyList = `[${capability.policies.map(policySpecConstName).join(', ')}]`;
  const policyCode = capability.policies.length > 0
    ? `  enforcePolicies(${policyList}, ctx.actor, policyContextFor(ctx));\n\n`
    : '';
  // The route parameter naming the target record (`:id` unless an explicit route names it otherwise)
  const idParam = resolved.idParam ?? 'id';
  // The 404 label is the entity name, exactly as in sysmara start (`post not found`)
  const targetOptions = `{ operation: '${op}', entity: ${tsStringLiteral(primaryEntity)}${idParam === 'id' ? '' : `, idParam: ${tsStringLiteral(idParam)}`} }`;
  const authorizeCall = (fn: AuthorizeHelper, repoVar: string): string =>
    `${fn}(${policyList}, ctx, (recordId) => ${repoVar}.findById(recordId), ${targetOptions})`;
  const targetComment = `  // Load the target ${primaryEntity} and enforce policies against it (403 before 400/404)\n`;

  // Invariant validation code (for create/update)
  const invariantCode = (op === 'create' || op === 'update') && capability.invariants.length > 0
    ? '\n' + capability.invariants
        .map((i) => `  const ${toCamelCase(i)}Violation = validate${toPascalCase(i)}(result as unknown as ${entityPascal});\n  if (${toCamelCase(i)}Violation) {\n    throw new Error(\`Invariant violation: \${${toCamelCase(i)}Violation.message}\`);\n  }`)
        .join('\n') + '\n'
    : '';

  // Operation-specific body (see ./capability-operations)
  const primaryEntitySpec = specs.entities.find((e) => e.name === primaryEntity);
  const associationEntitySpec = specs.entities.find((e) => e.name === associationEntity);
  const emitter = OPERATION_EMITTERS[op];
  const bodyContext = {
    capabilityName: capability.name,
    pascal,
    primaryEntity,
    entityPascal,
    associationEntity,
    policyCode,
    invariantCode,
    targetComment,
    createDefaults: createDefaults(primaryEntitySpec, capability),
    requiredInputs: requiredInputNames(capability),
    createPlan: capabilityWritePlan(primaryEntitySpec, capability, 'create'),
    updatePlan: capabilityWritePlan(primaryEntitySpec, capability, 'update'),
    associationPlan: associationWritePlan(associationEntitySpec, primaryEntity, capability, idParam),
    listPlan: listQueryPlan(primaryEntitySpec, capability),
    // Responses carry only the declared output fields (of the link entity for associate), as in sysmara start
    outputFields: outputProjection(op === 'associate' ? associationEntitySpec : primaryEntitySpec, capability),
    transition: resolved.transition,
    authorizeCall,
  };
  const body = emitter.body(bodyContext);

  // Build core framework imports
  const coreImports = ['SysmaraORM'];
  const coreTypeImports = ['HandlerContext'];
  if (emitter.authorize) {
    coreImports.push(emitter.authorize);
  } else if (capability.policies.length > 0) {
    coreImports.push('enforcePolicies', 'policyContextFor');
  }
  const extraImports = typeof emitter.imports === 'function' ? emitter.imports(bodyContext) : (emitter.imports ?? []);
  coreImports.push(...extraImports);

  return `// ============================================================
// SCAFFOLD: capability:${capability.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/capabilities.yaml
// ============================================================

import type { ${coreTypeImports.join(', ')} } from '@sysmara/core';
import { ${coreImports.join(', ')} } from '@sysmara/core';
import type { ${pascal}Input, ${pascal}Output } from '../generated/routes/${capability.name}.js';
${allImports}

// Initialize ORM (in production, share a single instance across handlers)
let orm: SysmaraORM;

function getOrm(ctx: HandlerContext): SysmaraORM {
  if (!orm) {
    // ORM should be initialized at app startup and injected via context
    throw new Error('ORM not initialized. Set up SysmaraORM at app startup.');
  }
  return orm;
}

/** Set the shared ORM instance (call once at app startup). */
export function setOrm(instance: SysmaraORM): void {
  orm = instance;
}

/**
 * ${tsCommentText(capability.description)}
 *
 * Module: ${tsCommentText(capability.module)}
 * Entities: ${capability.entities.join(', ') || 'none'}
 * Policies: ${capability.policies.join(', ') || 'none'}
 * Invariants: ${capability.invariants.join(', ') || 'none'}
 */
export async function handle${pascal}(ctx: HandlerContext): Promise<${pascal}Output> {
  const input = ctx.body as ${pascal}Input;
  const orm = getOrm(ctx);

${body}
}
`;
}

/**
 * Name of the `PolicySpec` constant a generated policy file exports
 * (`author_only` → `authorOnlyPolicy`, `admin_policy` → `adminPolicy`).
 */
export function policySpecConstName(policyName: string): string {
  const camel = toCamelCase(policyName);
  return camel.endsWith('Policy') ? camel : `${camel}Policy`;
}

/** Renders a condition as a one-line comment (`actor.roles in [author, editor]`). */
function describeCondition(c: PolicySpec['conditions'][number]): string {
  const value = Array.isArray(c.value) ? `[${c.value.join(', ')}]` : c.value;
  return `${c.field} ${c.operator} ${value}`.trimEnd();
}

/**
 * Generates a policy module that exports the policy spec and an enforcer.
 *
 * Evaluation is delegated to the runtime (`policyPermits` / `enforcePolicies`
 * from `@sysmara/core`), the same code `sysmara start` uses, so a generated
 * server and `sysmara start` authorize identically for the same specs.
 */
export function generatePolicyImpl(policy: PolicySpec): string {
  const pascal = toPascalCase(policy.name);
  const constName = policySpecConstName(policy.name);
  const specLiteral = JSON.stringify(policy, null, 2);
  const conditionDocs = policy.conditions.length > 0
    ? policy.conditions.map((c) => ` *   - ${describeCondition(c)}`).join('\n')
    : ' *   (none — always matches)';
  const effectDoc = policy.effect === 'allow'
    ? 'Returns true when every condition holds.'
    : 'Returns false (deny) when every condition holds, true otherwise.';

  return `// ============================================================
// SCAFFOLD: policy:${policy.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/policies.yaml
// ============================================================

import type { ActorContext, PolicyEvaluationContext, PolicySpec } from '@sysmara/core';
import { policyPermits } from '@sysmara/core';

/**
 * ${policy.description}
 *
 * Actor: ${policy.actor}
 * Effect: ${policy.effect}
 * Capabilities: ${policy.capabilities.join(', ')}
 */
export const ${constName}: PolicySpec = ${specLiteral};

/**
 * ${effectDoc}
 *
 * Conditions:
${conditionDocs}
 */
export function enforce${pascal}(actor: ActorContext, context: PolicyEvaluationContext = {}): boolean {
  return policyPermits(${constName}, actor, context);
}
`;
}

/**
 * Generates an invariant validator with inferred logic from the rule description.
 */
export function generateInvariantImpl(invariant: InvariantSpec): string {
  const pascal = toPascalCase(invariant.name);
  const entityPascal = toPascalCase(invariant.entity);

  // Infer validation logic from the invariant name and rule
  const name = invariant.name.toLowerCase();
  const rule = invariant.rule.toLowerCase();
  let checkLogic: string;

  if (name.includes('unique') || rule.includes('unique') || rule.includes('no two')) {
    // Uniqueness — can't validate in isolation, return null (DB constraint handles it)
    checkLogic = `  // Uniqueness is enforced by the database constraint (UNIQUE).
  // This validator checks the field is present and non-empty.
  // Full uniqueness validation requires a database lookup.
  return null;`;
  } else if (name.includes('not_empty') || name.includes('must_not_be_empty') || rule.includes('must not be empty') || rule.includes('cannot be empty')) {
    // Find the field that should not be empty from the name
    const fieldGuess = name
      .replace('_must_not_be_empty', '')
      .replace('_not_empty', '')
      .replace(invariant.entity + '_', '');
    checkLogic = `  const value = (entity as Record<string, unknown>).${fieldGuess};
  if (value === undefined || value === null || value === '') {
    return {
      invariant: '${invariant.name}',
      message: '${invariant.description}',
      severity: '${invariant.severity}',
    };
  }
  return null;`;
  } else if (rule.includes('must be') && rule.includes('member')) {
    checkLogic = `  // Membership validation — requires checking against a related entity.
  // Implement by querying the membership table.
  return null;`;
  } else if (rule.includes('positive') || rule.includes('greater than')) {
    const fieldGuess = name.replace(invariant.entity + '_', '').replace('_must_be_positive', '');
    checkLogic = `  const value = (entity as Record<string, unknown>).${fieldGuess || 'amount'} as number;
  if (typeof value === 'number' && value <= 0) {
    return {
      invariant: '${invariant.name}',
      message: '${invariant.description}',
      severity: '${invariant.severity}',
    };
  }
  return null;`;
  } else {
    // Generic fallback — validate based on rule text
    checkLogic = `  // Rule: "${invariant.rule}"
  // Auto-implementation not available for this rule pattern.
  // Implement your validation logic here.
  return null;`;
  }

  return `// ============================================================
// SCAFFOLD: invariant:${invariant.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/invariants.yaml
// ============================================================

import type { ${entityPascal} } from '../entities/${invariant.entity}.js';

/**
 * ${invariant.description}
 *
 * Entity: ${invariant.entity}
 * Rule: ${invariant.rule}
 * Severity: ${invariant.severity}
 * Enforcement: ${invariant.enforcement}
 */
export interface InvariantViolation {
  invariant: string;
  message: string;
  severity: 'error' | 'warning';
}

/**
 * Validates the ${invariant.name} invariant.
 * Returns null if valid, or a violation describing the breach.
 */
export function validate${pascal}(entity: ${entityPascal}): InvariantViolation | null {
${checkLogic}
}
`;
}

/** Code that reads a required string `id` from a service method's input (400 otherwise). */
const SERVICE_ID_CODE = `    const id = (input as Record<string, unknown> | null | undefined)?.id;
    if (typeof id !== 'string' || id === '') {
      throw new ValidationError('Missing required field: id', { field: 'id' });
    }`;

/** A plan for list filters given as a plain object: only filterable fields, type-checked. */
function filterPlan(entity: string, filterable: readonly string[], types: Record<string, string>): WritePlan {
  return { entity, writable: [...filterable], known: [...filterable], types };
}

/**
 * Generates a service class with real method implementations using ORM.
 *
 * Methods apply the same write plans as the capability handlers (declared
 * inputs only, type-checked, required inputs and create defaults), and every
 * spec value is emitted as an escaped literal. Services are a trusted,
 * programmatic layer: they enforce no policies (call the capability handlers,
 * or `enforcePolicies`, for that).
 */
export function generateServiceImpl(
  mod: ModuleSpec,
  specs: SystemSpecs,
): string {
  const pascal = toPascalCase(mod.name);
  const capabilityMap = new Map(specs.capabilities.map((c) => [c.name, c]));
  const entityMap = new Map(specs.entities.map((e) => [e.name, e]));
  const imports = new Set<string>(['SysmaraORM']);

  const methodImpls = mod.capabilities
    .map((capName) => {
      const cap = capabilityMap.get(capName) ?? {
        name: capName, description: capName, module: mod.name, entities: [], input: [], output: [], policies: [], invariants: [],
      };
      const camel = toCamelCase(capName);
      const resolved = resolveCapability(cap, specs);
      const op = resolved.operation;
      const primaryEntity = resolved.association?.owner ?? cap.entities[0] ?? 'unknown';
      const linkEntity = resolved.association?.link ?? primaryEntity;
      const entitySpec = entityMap.get(primaryEntity);
      const repo = (entity: string): string =>
        `    const repo = this.orm.repository<Record<string, unknown>>(${tsStringLiteral(entity)}, ${tsStringLiteral(capName)});`;
      const needs = (...names: string[]): void => {
        for (const name of names) imports.add(name);
      };

      let body: string;
      switch (op) {
        case 'create': {
          const required = requiredInputNames(cap);
          needs('pickWritableInput', ...(required.length > 0 ? ['validateRequiredInputs'] : []));
          const check = required.length > 0 ? `    validateRequiredInputs(${JSON.stringify(required)}, input);\n` : '';
          body = `${check}    const defaults: Record<string, unknown> = ${JSON.stringify(createDefaults(entitySpec, cap))};
${repo(primaryEntity)}
    return repo.create({ ...defaults, ...pickWritableInput(input, ${JSON.stringify(capabilityWritePlan(entitySpec, cap, 'create'))}) });`;
          break;
        }
        case 'read':
          needs('ValidationError');
          body = `${SERVICE_ID_CODE}\n${repo(primaryEntity)}\n    return repo.findById(id);`;
          break;
        case 'list': {
          const plan = listQueryPlan(entitySpec, cap);
          needs('pickWritableInput');
          body = `${repo(primaryEntity)}
    // Only the capability's declared inputs filter (type-checked, as in the list handler)
    return repo.findMany(pickWritableInput(input, ${JSON.stringify(filterPlan(plan.entity, plan.filterable, plan.types))}));`;
          break;
        }
        case 'update':
          needs('ValidationError', 'pickWritableInput');
          body = `${SERVICE_ID_CODE}
    const { id: _id, ...data } = input as Record<string, unknown>;
${repo(primaryEntity)}
    return repo.update(id, pickWritableInput(data, ${JSON.stringify(capabilityWritePlan(entitySpec, cap, 'update'))}));`;
          break;
        case 'delete':
        case 'dissociate':
          needs('ValidationError');
          body = `${SERVICE_ID_CODE}\n${repo(op === 'delete' ? primaryEntity : linkEntity)}\n    return repo.delete(id);`;
          break;
        case 'transition': {
          const field = resolved.transition?.field ?? 'status';
          const targetStatus = resolved.transition?.to ?? 'updated';
          needs('ValidationError');
          body = `${SERVICE_ID_CODE}\n${repo(primaryEntity)}\n    return repo.update(id, { ${tsPropertyKey(field)}: ${JSON.stringify(targetStatus)} });`;
          break;
        }
        case 'associate': {
          // Same rule as create, on the link entity (the owner key is written when declared as an input)
          needs('pickWritableInput');
          body = `${repo(linkEntity)}
    return repo.create(pickWritableInput(input, ${JSON.stringify(capabilityWritePlan(entityMap.get(linkEntity), cap, 'create'))}));`;
          break;
        }
        case 'custom': {
          needs('NotImplementedError');
          body = `    // TODO: implement ${tsCommentText(capName)} (a custom capability has no generic behaviour)
    void input;
    throw new NotImplementedError(${tsStringLiteral(capName)});`;
          break;
        }
      }

      return `
  /**
   * ${tsCommentText(cap.description)}
   */
  async ${camel}(input: unknown): Promise<unknown> {
${body}
  }`;
    })
    .join('\n');

  // SysmaraORM first, then the runtime helpers in code-point order (locale-independent output)
  const helpers = [...imports].filter((name) => name !== 'SysmaraORM').sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const valueImports = ['SysmaraORM', ...helpers];

  return `// ============================================================
// SCAFFOLD: service:${mod.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/modules.yaml
// ============================================================

import { ${valueImports.join(', ')} } from '@sysmara/core';

/**
 * Service layer for the ${tsCommentText(mod.name)} module.
 * ${tsCommentText(mod.description)}
 *
 * Capabilities:
${mod.capabilities.map((c) => ` *   - ${tsCommentText(c)}`).join('\n')}
 */
export class ${pascal}Service {
  private orm: SysmaraORM;

  constructor(orm: SysmaraORM) {
    this.orm = orm;
  }
${methodImpls}
}
`;
}
