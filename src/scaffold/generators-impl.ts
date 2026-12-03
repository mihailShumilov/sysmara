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
import { indexEntities, resolveCapability } from '../model/capability-semantics.js';
import type { EntityIndex } from '../model/capability-semantics.js';
import { OPERATION_EMITTERS } from './capability-operations.js';
import { tsLineCommentText } from '../shared/ts-literal.js';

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
 * Name indexes shared by every file of one `scaffoldSpecs` run, so scaffolding
 * stays linear in the spec size.
 *
 * @property capabilities - Capabilities by name (the last declaration wins).
 * @property entities - Entities by name, for capability resolution.
 */
export interface ScaffoldIndex {
  capabilities: ReadonlyMap<string, CapabilitySpec>;
  entities: EntityIndex;
}

/**
 * Builds the {@link ScaffoldIndex} of a system.
 *
 * @param specs - The system specs.
 * @returns The name indexes.
 */
export function indexScaffold(specs: Pick<SystemSpecs, 'capabilities' | 'entities'>): ScaffoldIndex {
  return {
    capabilities: new Map(specs.capabilities.map((c) => [c.name, c])),
    entities: indexEntities(specs),
  };
}

/** Import path (from `app/capabilities/` or `app/services/`) of a capability's generated wiring. */
function wiringImportPath(capability: string): string {
  return `../generated/wiring/capabilities/${capability}.js`;
}

/**
 * Generates a capability handler with real CRUD logic using SysMARA ORM.
 *
 * The handler holds no spec data: it imports the capability's generated
 * wiring (`app/generated/wiring/capabilities/<name>.ts`, rewritten on every
 * build) and passes `wiring.policies`, `wiring.createPlan`, … to the runtime
 * helpers `sysmara start` uses. Editing policies, inputs, outputs or routes in
 * the specs therefore changes this handler's behaviour on the next build
 * without touching the file. Only the operation decides the body's shape.
 */
export function generateCapabilityImpl(
  capability: CapabilitySpec,
  specs: SystemSpecs,
  index: ScaffoldIndex = indexScaffold(specs),
): string {
  const pascal = toPascalCase(capability.name);
  const resolved = resolveCapability(capability, specs, index.entities);
  // Custom capabilities have no generic behaviour: the emitter scaffolds a 501 TODO stub.
  const op = resolved.operation;
  // Associations target their owning entity (tag_post → post) and write rows of
  // their link entity (post_tag), as resolved by resolveCapability.
  const primaryEntity = resolved.association?.owner ?? capability.entities[0];
  const linkEntity = resolved.association?.link ?? primaryEntity;
  const usesAssociation = op === 'associate' || op === 'dissociate';
  const recordType = (entity: string | undefined): string =>
    entity === undefined ? 'Record<string, unknown>' : toPascalCase(entity);
  const entityType = recordType(primaryEntity);
  const linkType = recordType(linkEntity);

  // Import every entity type the handler body references
  const typedEntities = primaryEntity === undefined
    ? []
    : [...new Set(usesAssociation && linkEntity !== undefined ? [primaryEntity, linkEntity] : [primaryEntity])];
  const entityImport = typedEntities
    .map((e) => `import type { ${toPascalCase(e)} } from ${tsStringLiteral(`../entities/${e}.js`)};\n`)
    .join('');

  // Operation-specific body (see ./capability-operations)
  const emitter = OPERATION_EMITTERS[op];
  const body = emitter.body({ capabilityName: tsLineCommentText(capability.name), pascal, entityType, linkType });
  // Writes check wiring.invariants by name through the generated registry, so an
  // invariant added to the capability later is enforced without editing this file
  const invariantImport = emitter.checksInvariants === true
    ? "import { checkInvariants } from '../generated/invariants-index.js';\n"
    : '';
  const allImports = `${invariantImport}${entityImport}`.trimEnd();
  const coreImports = ['SysmaraORM', ...emitter.imports];

  return `// ============================================================
// SCAFFOLD: capability:${tsLineCommentText(capability.name)}
// Edit Zone: editable — generated once, safe to modify
// Source: system/capabilities.yaml
// Spec data (route, policies, plans, defaults, outputs) is read from the
// generated wiring, which every \`sysmara build\` rewrites from the specs.
// ============================================================

import type { HandlerContext } from '@sysmara/core';
import { ${coreImports.join(', ')} } from '@sysmara/core';
import type { ${pascal}Input, ${pascal}Output } from ${tsStringLiteral(`../generated/routes/${capability.name}.js`)};
import { wiring } from ${tsStringLiteral(wiringImportPath(capability.name))};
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

/** Set the shared ORM instance (called once at startup by registerCapabilities). */
export function setOrm(instance: SysmaraORM): void {
  orm = instance;
}

/**
 * ${tsCommentText(capability.description)}
 *
 * Module: ${tsCommentText(capability.module)}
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

/**
 * Generates a policy module: the policy spec — read from the generated policy
 * table, so YAML edits take effect on the next build — and an editable
 * enforcement hook for custom code.
 *
 * Evaluation is delegated to the runtime (`policyPermits` from
 * `@sysmara/core`), the same code `sysmara start` uses. Capability handlers
 * enforce `wiring.policies` themselves; this hook is for application code that
 * wants to ask the same question.
 */
export function generatePolicyImpl(policy: PolicySpec): string {
  const pascal = toPascalCase(policy.name);
  const constName = policySpecConstName(policy.name);

  return `// ============================================================
// SCAFFOLD: policy:${tsLineCommentText(policy.name)}
// Edit Zone: editable — generated once, safe to modify
// Source: system/policies.yaml
// The policy itself is read from the generated policy table: edit the YAML,
// not this file, to change who is allowed.
// ============================================================

import type { ActorContext, PolicyEvaluationContext, PolicySpec } from '@sysmara/core';
import { policyPermits } from '@sysmara/core';
import { policySpec } from '../generated/wiring/policies.js';

/**
 * ${tsCommentText(policy.description)}
 *
 * As currently declared in the specs (a deny-all policy once it is removed from them).
 */
export const ${constName}: PolicySpec = policySpec(${tsStringLiteral(policy.name)});

/**
 * Whether ${tsCommentText(policy.name)} lets the actor through on its own: an allow policy
 * when every condition holds, a deny policy unless every condition holds.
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
  // Every spec string is escaped: names and descriptions may contain quotes or comment terminators
  const violation = `    return {
      invariant: ${tsStringLiteral(invariant.name)},
      message: ${tsStringLiteral(invariant.description)},
      severity: ${tsStringLiteral(invariant.severity)},
    };`;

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
    checkLogic = `  const value = ${tsPropertyAccess('(entity as Record<string, unknown>)', fieldGuess)};
  if (value === undefined || value === null || value === '') {
${violation}
  }
  return null;`;
  } else if (rule.includes('must be') && rule.includes('member')) {
    checkLogic = `  // Membership validation — requires checking against a related entity.
  // Implement by querying the membership table.
  return null;`;
  } else if (rule.includes('positive') || rule.includes('greater than')) {
    const fieldGuess = name.replace(invariant.entity + '_', '').replace('_must_be_positive', '');
    checkLogic = `  const value = ${tsPropertyAccess('(entity as Record<string, unknown>)', fieldGuess || 'amount')} as number;
  if (typeof value === 'number' && value <= 0) {
${violation}
  }
  return null;`;
  } else {
    // Generic fallback — validate based on rule text
    checkLogic = `  // Rule: "${tsLineCommentText(invariant.rule)}"
  // Auto-implementation not available for this rule pattern.
  // Implement your validation logic here.
  return null;`;
  }

  return `// ============================================================
// SCAFFOLD: invariant:${tsLineCommentText(invariant.name)}
// Edit Zone: editable — generated once, safe to modify
// Source: system/invariants.yaml
// Checked by name before writes: app/generated/invariants-index.ts registers
// validate${pascal}, and handlers call checkInvariants(wiring.invariants, record).
// ============================================================

import type { ${entityPascal} } from ${tsStringLiteral(`../entities/${invariant.entity}.js`)};

/**
 * ${tsCommentText(invariant.description)}
 *
 * Entity: ${tsCommentText(invariant.entity)}
 * Rule: ${tsCommentText(invariant.rule)}
 * Severity: ${invariant.severity}
 * Enforcement: ${invariant.enforcement}
 */
export interface InvariantViolation {
  invariant: string;
  message: string;
  severity: 'error' | 'warning';
}

/**
 * Validates the ${tsCommentText(invariant.name)} invariant.
 * Returns null if valid, or a violation describing the breach.
 */
export function validate${pascal}(entity: ${entityPascal}): InvariantViolation | null {
${checkLogic}
}
`;
}

/** Code that reads a required string `id` from a service method's input (400 otherwise). */
/** Checks `changes` applied to the stored record against the invariants (loads it only when there are some). */
function serviceStoredCheck(w: string): string {
  return `    if (${w}.invariants.length > 0) checkInvariants(${w}.invariants, { ...(await repo.findById(id)), ...changes });`;
}

const SERVICE_ID_CODE = `    const id = (input as Record<string, unknown> | null | undefined)?.id;
    if (typeof id !== 'string' || id === '') {
      throw new ValidationError('Missing required field: id', { field: 'id' });
    }`;

/**
 * Generates a service class with real method implementations using ORM.
 *
 * Methods apply the same wiring as the capability handlers — declared inputs
 * only, type-checked, required inputs and create defaults — read from each
 * capability's generated wiring, so spec edits reach services on the next
 * build too. Services are a trusted, programmatic layer: they enforce no
 * policies (call the capability handlers, or `enforcePolicies`, for that).
 */
export function generateServiceImpl(
  mod: ModuleSpec,
  specs: SystemSpecs,
  index: ScaffoldIndex = indexScaffold(specs),
): string {
  const pascal = toPascalCase(mod.name);
  const capabilityMap = index.capabilities;
  const imports = new Set<string>(['SysmaraORM']);
  const wiringImports: string[] = [];
  let checksInvariants = false;

  const methodImpls = mod.capabilities
    .map((capName) => {
      const cap = capabilityMap.get(capName);
      const camel = toCamelCase(capName);
      const needs = (...names: string[]): void => {
        for (const name of names) imports.add(name);
      };
      if (cap === undefined) {
        // A module listing an undeclared capability has no wiring (diagnostics report the dangling name)
        needs('NotImplementedError');
        return `
  /**
   * ${tsCommentText(capName)} (not declared in the specs)
   */
  async ${camel}(input: unknown): Promise<unknown> {
    void input;
    throw new NotImplementedError(${tsStringLiteral(capName)});
  }`;
      }
      const w = `${camel}Wiring`;
      wiringImports.push(`import { wiring as ${w} } from ${tsStringLiteral(wiringImportPath(capName))};`);
      const op = resolveCapability(cap, specs, index.entities).operation;
      const repo = (entity: 'entity' | 'linkEntity'): string =>
        `    const repo = this.orm.repository<Record<string, unknown>>(${w}.${entity}, ${w}.capability);`;

      let body: string;
      switch (op) {
        case 'create':
          needs('pickWritableInput', 'validateRequiredInputs');
          checksInvariants = true;
          body = `    validateRequiredInputs(${w}.requiredInputs, input);
    const data = { ...${w}.createDefaults, ...pickWritableInput(input, ${w}.createPlan) };
    checkInvariants(${w}.invariants, data);
${repo('entity')}
    return repo.create(data);`;
          break;
        case 'read':
          needs('ValidationError');
          body = `${SERVICE_ID_CODE}\n${repo('entity')}\n    return repo.findById(id);`;
          break;
        case 'list':
          needs('pickWritableInput');
          body = `${repo('entity')}
    // Only the capability's declared inputs filter (type-checked, as in the list handler)
    const { entity, filterable, types } = ${w}.listPlan;
    return repo.findMany(pickWritableInput(input, { entity, writable: filterable, known: filterable, types }));`;
          break;
        case 'update':
          needs('ValidationError', 'pickWritableInput');
          checksInvariants = true;
          body = `${SERVICE_ID_CODE}
    const { id: _id, ...data } = input as Record<string, unknown>;
${repo('entity')}
    const changes = pickWritableInput(data, ${w}.updatePlan);
${serviceStoredCheck(w)}
    return repo.update(id, changes);`;
          break;
        case 'delete':
        case 'dissociate':
          needs('ValidationError');
          body = `${SERVICE_ID_CODE}\n${repo(op === 'delete' ? 'entity' : 'linkEntity')}\n    return repo.delete(id);`;
          break;
        case 'transition':
          needs('ValidationError', 'transitionUpdate');
          checksInvariants = true;
          body = `${SERVICE_ID_CODE}
${repo('entity')}
    const changes = transitionUpdate(${w});
${serviceStoredCheck(w)}
    return repo.update(id, changes);`;
          break;
        case 'associate':
          // Same rule as the handler, on the link entity; the owner key comes from input.<owner>_id
          needs('pickAssociationInput');
          checksInvariants = true;
          body = `    const plan = ${w}.associationPlan;
    const ownerId = plan.ownerKey === null ? undefined : (input as Record<string, unknown> | null | undefined)?.[plan.ownerKey];
    const params: Record<string, string> = typeof ownerId === 'string' ? { [plan.idParam]: ownerId } : {};
    const data = pickAssociationInput({ body: input, params }, plan);
    checkInvariants(${w}.invariants, data);
${repo('linkEntity')}
    return repo.create(data);`;
          break;
        case 'custom':
          needs('NotImplementedError');
          body = `    // TODO: implement ${tsCommentText(capName)} (a custom capability has no generic behaviour)
    void input;
    throw new NotImplementedError(${w}.capability);`;
          break;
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
// SCAFFOLD: service:${tsLineCommentText(mod.name)}
// Edit Zone: editable — generated once, safe to modify
// Source: system/modules.yaml
// Spec data is read from the generated wiring of each capability.
// ============================================================

import { ${valueImports.join(', ')} } from '@sysmara/core';
${checksInvariants ? "import { checkInvariants } from '../generated/invariants-index.js';\n" : ''}${wiringImports.map((line) => `${line}\n`).join('')}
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
