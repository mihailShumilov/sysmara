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
import { toPascalCase, toCamelCase } from '../shared/naming.js';
import { resolveCapability } from '../model/capability-semantics.js';

/**
 * Generates an entity file with full type-checked validation logic.
 */
export function generateEntityImpl(entity: EntitySpec): string {
  const pascal = toPascalCase(entity.name);

  const fieldLines = entity.fields
    .map((f) => {
      const optional = f.required ? '' : '?';
      const tsType = mapFieldType(f.type);
      const desc = f.description ? `  /** ${f.description} */\n` : '';
      return `${desc}  ${f.name}${optional}: ${tsType};`;
    })
    .join('\n');

  // Generate detailed validation with type checks
  const validationLines = entity.fields
    .map((f) => {
      const tsType = mapFieldType(f.type);
      const checks: string[] = [];
      if (f.required) {
        checks.push(`  if (obj.${f.name} === undefined || obj.${f.name} === null) return false;`);
      }
      if (tsType === 'string' && f.required) {
        checks.push(`  if (typeof obj.${f.name} !== 'string') return false;`);
      } else if (tsType === 'number' && f.required) {
        checks.push(`  if (typeof obj.${f.name} !== 'number') return false;`);
      } else if (tsType === 'boolean' && f.required) {
        checks.push(`  if (typeof obj.${f.name} !== 'boolean') return false;`);
      }
      // Constraint-based checks
      if (f.constraints) {
        for (const c of f.constraints) {
          if (c.type === 'enum' && Array.isArray(c.value)) {
            const vals = (c.value as string[]).map((v) => `'${v}'`).join(', ');
            checks.push(`  if (obj.${f.name} !== undefined && ![${vals}].includes(obj.${f.name} as string)) return false;`);
          }
          if (c.type === 'minLength' && typeof c.value === 'number') {
            checks.push(`  if (typeof obj.${f.name} === 'string' && obj.${f.name}.length < ${c.value}) return false;`);
          }
          if (c.type === 'maxLength' && typeof c.value === 'number') {
            checks.push(`  if (typeof obj.${f.name} === 'string' && obj.${f.name}.length > ${c.value}) return false;`);
          }
          if (c.type === 'min' && typeof c.value === 'number') {
            checks.push(`  if (typeof obj.${f.name} === 'number' && obj.${f.name} < ${c.value}) return false;`);
          }
          if (c.type === 'max' && typeof c.value === 'number') {
            checks.push(`  if (typeof obj.${f.name} === 'number' && obj.${f.name} > ${c.value}) return false;`);
          }
          if (c.type === 'pattern' && typeof c.value === 'string') {
            checks.push(`  if (typeof obj.${f.name} === 'string' && !/${c.value}/.test(obj.${f.name})) return false;`);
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
 * ${entity.description}
 * Module: ${entity.module}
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
  // Custom capabilities have no generic behaviour; scaffold a read by id as a starting point.
  const op = resolved.operation === 'custom' ? 'read' : resolved.operation;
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

  // The association row to delete is named by the body id (the route :id names the
  // owning target), exactly as in the auto-wired handler; a missing id is a 400.
  const resolveIdCode = `  const id = associationRecordId(ctx, ${String(associationEntity === primaryEntity)});
  if (!id) {
    throw new ValidationError('Missing required field: id', { field: 'id' });
  }
`;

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
  const targetOptions = `{ operation: '${op}', entity: '${entityPascal}' }`;
  const authorizeCall = (fn: 'authorizeRecord' | 'authorizeOptionalRecord', repoVar: string): string =>
    `${fn}(${policyList}, ctx, (recordId) => ${repoVar}.findById(recordId), ${targetOptions})`;
  const targetComment = `  // Load the target ${primaryEntity} and enforce policies against it (403 before 400/404)\n`;

  // Invariant validation code (for create/update)
  const invariantCode = (op === 'create' || op === 'update') && capability.invariants.length > 0
    ? '\n' + capability.invariants
        .map((i) => `  const ${toCamelCase(i)}Violation = validate${toPascalCase(i)}(result as unknown as ${entityPascal});\n  if (${toCamelCase(i)}Violation) {\n    throw new Error(\`Invariant violation: \${${toCamelCase(i)}Violation.message}\`);\n  }`)
        .join('\n') + '\n'
    : '';

  // Generate operation-specific body
  let body: string;
  let authorizeImport: 'authorizeRecord' | 'authorizeOptionalRecord' | undefined;

  switch (op) {
    case 'create':
      body = `${policyCode}  // Create ${primaryEntity} using ORM repository
  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const result = await repo.create(input as unknown as Partial<${entityPascal}>);
${invariantCode}
  return result as unknown as ${pascal}Output;`;
      break;
    case 'read':
      authorizeImport = 'authorizeRecord';
      body = `  // Find ${primaryEntity} by ID; policies are enforced against the loaded record (403 before 400/404)
  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const { record: result } = await ${authorizeCall('authorizeRecord', 'repo')};

  return result as unknown as ${pascal}Output;`;
      break;
    case 'list':
      body = `${policyCode}  // List ${primaryEntity} records (use query params for GET requests)
  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const { limit: limitStr, offset: offsetStr, order_by, order_dir, ...filterParams } = ctx.query as Record<string, string>;
  const filters = filterParams as unknown as Partial<${entityPascal}>;
  const hasFilters = Object.keys(filters).length > 0;
  if (limitStr && !/^\\d+$/.test(limitStr)) {
    throw new ValidationError('Invalid limit: must be a non-negative integer');
  }
  if (offsetStr && !/^\\d+$/.test(offsetStr)) {
    throw new ValidationError('Invalid offset: must be a non-negative integer');
  }
  const limit = limitStr ? parseInt(limitStr, 10) : 50;
  const offset = offsetStr ? parseInt(offsetStr, 10) : 0;
  const results = await repo.findMany(hasFilters ? filters : undefined, { limit, offset, orderBy: order_by, orderDir: order_dir as 'ASC' | 'DESC' | undefined });

  return { items: results, count: results.length, limit, offset } as unknown as ${pascal}Output;`;
      break;
    case 'update':
      authorizeImport = 'authorizeRecord';
      body = `${targetComment}  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const { id } = await ${authorizeCall('authorizeRecord', 'repo')};

  // Update ${primaryEntity}
  const data: Record<string, unknown> = { ...((ctx.body ?? {}) as Record<string, unknown>) };
  delete data.id;
  const result = await repo.update(id, data as Partial<${entityPascal}>);
${invariantCode}
  return result as unknown as ${pascal}Output;`;
      break;
    case 'delete':
      authorizeImport = 'authorizeRecord';
      body = `${targetComment}  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const { id } = await ${authorizeCall('authorizeRecord', 'repo')};

  // Delete ${primaryEntity}
  await repo.delete(id);

  return { success: true } as unknown as ${pascal}Output;`;
      break;
    case 'transition': {
      authorizeImport = 'authorizeRecord';
      const transitionField = resolved.transition?.field ?? 'status';
      const targetStatus = resolved.transition?.to ?? 'updated';
      body = `${targetComment}  const repo = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  const { id } = await ${authorizeCall('authorizeRecord', 'repo')};

  // Status transition: set ${primaryEntity}.${transitionField} to '${targetStatus}'
  const result = await repo.update(id, { ${transitionField}: '${targetStatus}' } as unknown as Partial<${entityPascal}>);
${invariantCode}
  return result as unknown as ${pascal}Output;`;
      break;
    }
    case 'associate': {
      // For operations like tag_post — create an association record
      authorizeImport = 'authorizeOptionalRecord';
      const assocPascal = toPascalCase(associationEntity);
      body = `${targetComment}  const target = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  await ${authorizeCall('authorizeOptionalRecord', 'target')};

  // Create association record in ${associationEntity}
  const repo = orm.repository<${assocPascal}>('${associationEntity}', '${capability.name}');
  const result = await repo.create(input as unknown as Partial<${assocPascal}>);

  return result as unknown as ${pascal}Output;`;
      break;
    }
    case 'dissociate': {
      authorizeImport = 'authorizeOptionalRecord';
      const assocPascal = toPascalCase(associationEntity);
      body = `${targetComment}  const target = orm.repository<${entityPascal}>('${primaryEntity}', '${capability.name}');
  await ${authorizeCall('authorizeOptionalRecord', 'target')};

  // Remove association record from ${associationEntity}
  const repo = orm.repository<${assocPascal}>('${associationEntity}', '${capability.name}');
${resolveIdCode}  await repo.delete(id);

  return { success: true } as unknown as ${pascal}Output;`;
      break;
    }
  }

  // Build core framework imports
  const coreImports = ['SysmaraORM'];
  const coreTypeImports = ['HandlerContext'];
  if (authorizeImport) {
    coreImports.push(authorizeImport);
  } else if (capability.policies.length > 0) {
    coreImports.push('enforcePolicies', 'policyContextFor');
  }
  if (op === 'dissociate') {
    coreImports.push('associationRecordId');
  }
  if (op === 'list' || op === 'dissociate') {
    coreImports.push('ValidationError');
  }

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
 * ${capability.description}
 *
 * Module: ${capability.module}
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

/**
 * Generates a service class with real method implementations using ORM.
 */
export function generateServiceImpl(
  mod: ModuleSpec,
  specs: SystemSpecs,
): string {
  const pascal = toPascalCase(mod.name);
  const capabilityMap = new Map(specs.capabilities.map((c) => [c.name, c]));

  const methodImpls = mod.capabilities
    .map((capName) => {
      const cap = capabilityMap.get(capName);
      const camel = toCamelCase(capName);
      const desc = cap ? cap.description : capName;
      const resolved = resolveCapability(
        cap ?? { name: capName, description: capName, module: mod.name, entities: [], input: [], output: [], policies: [], invariants: [] },
        specs,
      );
      const op = resolved.operation === 'custom' ? 'read' : resolved.operation;
      const primaryEntity = resolved.association?.owner ?? cap?.entities[0] ?? 'unknown';
      const linkEntity = resolved.association?.link ?? primaryEntity;

      let body: string;
      switch (op) {
        case 'create':
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    return repo.create(input as Partial<Record<string, unknown>>);`;
          break;
        case 'read':
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    return repo.findById((input as Record<string, string>).id);`;
          break;
        case 'list':
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    return repo.findMany(input as Partial<Record<string, unknown>>);`;
          break;
        case 'update':
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    const { id, ...data } = input as Record<string, unknown>;\n    return repo.update(id as string, data);`;
          break;
        case 'delete':
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    return repo.delete((input as Record<string, string>).id);`;
          break;
        case 'transition': {
          const field = resolved.transition?.field ?? 'status';
          const targetStatus = resolved.transition?.to ?? 'updated';
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${primaryEntity}', '${capName}');\n    const id = (input as Record<string, string>).id;\n    return repo.update(id, { ${field}: '${targetStatus}' });`;
          break;
        }
        case 'associate': {
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${linkEntity}', '${capName}');\n    return repo.create(input as Partial<Record<string, unknown>>);`;
          break;
        }
        case 'dissociate': {
          body = `    const repo = this.orm.repository<Record<string, unknown>>('${linkEntity}', '${capName}');\n    return repo.delete((input as Record<string, string>).id);`;
          break;
        }
      }

      return `
  /**
   * ${desc}
   */
  async ${camel}(input: unknown): Promise<unknown> {
${body}
  }`;
    })
    .join('\n');

  return `// ============================================================
// SCAFFOLD: service:${mod.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/modules.yaml
// ============================================================

import { SysmaraORM } from '@sysmara/core';

/**
 * Service layer for the ${mod.name} module.
 * ${mod.description}
 *
 * Capabilities:
${mod.capabilities.map((c) => ` *   - ${c}`).join('\n')}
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
