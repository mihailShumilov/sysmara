/**
 * @module generators/invariant-property-tests
 *
 * Emits a property-based test for each invariant that exercises the
 * generated validator with a deterministic set of edge cases derived
 * from the invariant rule. This addresses the gap identified in the
 * SysMARA paper (and Reviewer 2): the generated scaffold guarantees a
 * call site is present, but does not by itself prove the validator
 * body is correct. These tests close that gap by giving the developer
 * (or an AI agent) a failing test the moment a wrong validator body
 * is committed.
 *
 * Rule-pattern recognition follows the same vocabulary as
 * generateInvariantImpl in scaffold/generators-impl.ts so emitted tests
 * align with the auto-generated validator implementations.
 */

import type { EntitySpec, InvariantSpec } from '../types/index.js';

function toPascalCase(str: string): string {
  return str
    .split(/[_\-\s]+/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('');
}

/** Derived test cases for a single invariant. */
interface PropertyTestCases {
  /** Field name on the entity that the invariant constrains. */
  field: string | null;
  /** TypeScript snippets producing valid-entity instances. */
  validCases: string[];
  /** TypeScript snippets producing invariant-violating instances. */
  invalidCases: string[];
  /** True when the generator could not derive cases (emits a skip+TODO). */
  unrecognized: boolean;
}

function buildEntityLiteral(
  entity: EntitySpec,
  overrides: Record<string, string>,
): string {
  const parts: string[] = [];
  for (const field of entity.fields) {
    if (Object.prototype.hasOwnProperty.call(overrides, field.name)) {
      parts.push(`    ${field.name}: ${overrides[field.name]}`);
      continue;
    }
    let defaultValue: string;
    switch (field.type) {
      case 'string':
        defaultValue = `'sample_${field.name}'`;
        break;
      case 'number':
        defaultValue = '1';
        break;
      case 'boolean':
        defaultValue = 'false';
        break;
      case 'date':
        defaultValue = 'new Date()';
        break;
      case 'array':
        defaultValue = '[]';
        break;
      default:
        defaultValue = 'undefined as unknown';
        break;
    }
    parts.push(`    ${field.name}: ${defaultValue}`);
  }
  return `{\n${parts.join(',\n')}\n  }`;
}

function deriveCases(invariant: InvariantSpec, entity: EntitySpec): PropertyTestCases {
  const name = invariant.name.toLowerCase();
  const rule = invariant.rule.toLowerCase();

  // ---- positive / greater-than-zero patterns ----
  if (
    rule.includes('> 0') ||
    rule.includes('greater than 0') ||
    name.endsWith('_must_be_positive') ||
    rule.includes('must be positive') ||
    rule.includes('strictly positive')
  ) {
    const field =
      entity.fields.find((f) =>
        name.includes(f.name.toLowerCase()) || rule.includes(f.name.toLowerCase()),
      )?.name ?? null;
    if (!field) {
      return { field: null, validCases: [], invalidCases: [], unrecognized: true };
    }
    return {
      field,
      validCases: [
        buildEntityLiteral(entity, { [field]: '1' }),
        buildEntityLiteral(entity, { [field]: '100' }),
      ],
      invalidCases: [
        buildEntityLiteral(entity, { [field]: '0' }),
        buildEntityLiteral(entity, { [field]: '-1' }),
        buildEntityLiteral(entity, { [field]: '-9999' }),
      ],
      unrecognized: false,
    };
  }

  // ---- non-negative / >= 0 patterns ----
  if (
    rule.includes('>= 0') ||
    rule.includes('cannot be negative') ||
    name.endsWith('_cannot_be_negative') ||
    rule.includes('non-negative') ||
    rule.includes('not negative')
  ) {
    const field =
      entity.fields.find((f) =>
        name.includes(f.name.toLowerCase()) || rule.includes(f.name.toLowerCase()),
      )?.name ?? null;
    if (!field) {
      return { field: null, validCases: [], invalidCases: [], unrecognized: true };
    }
    return {
      field,
      validCases: [
        buildEntityLiteral(entity, { [field]: '0' }),
        buildEntityLiteral(entity, { [field]: '1' }),
        buildEntityLiteral(entity, { [field]: '999999' }),
      ],
      invalidCases: [
        buildEntityLiteral(entity, { [field]: '-1' }),
        buildEntityLiteral(entity, { [field]: '-9999' }),
      ],
      unrecognized: false,
    };
  }

  // ---- non-empty / not empty patterns ----
  if (
    rule.includes('must not be empty') ||
    rule.includes('cannot be empty') ||
    name.endsWith('_not_empty') ||
    name.includes('not_empty')
  ) {
    const field =
      entity.fields.find((f) =>
        name.includes(f.name.toLowerCase()) || rule.includes(f.name.toLowerCase()),
      )?.name ?? null;
    if (!field) {
      return { field: null, validCases: [], invalidCases: [], unrecognized: true };
    }
    return {
      field,
      validCases: [
        buildEntityLiteral(entity, { [field]: "'abc'" }),
        buildEntityLiteral(entity, { [field]: "'sample'" }),
      ],
      invalidCases: [
        buildEntityLiteral(entity, { [field]: "''" }),
      ],
      unrecognized: false,
    };
  }

  // ---- uniqueness — not testable from a single entity, emit skip ----
  if (name.includes('unique') || rule.includes('unique') || rule.includes('no two')) {
    return {
      field: null,
      validCases: [],
      invalidCases: [],
      unrecognized: true,
    };
  }

  // ---- unknown pattern ----
  return { field: null, validCases: [], invalidCases: [], unrecognized: true };
}

/**
 * Generate the source text for an invariant property test file.
 *
 * The test imports the validator and asserts:
 *   - validator returns null for every valid case
 *   - validator returns a non-null violation for every invalid case
 *
 * When rule pattern recognition fails, the test is emitted with
 * `it.skip` and a TODO that a human or AI must fill in before the
 * invariant body can be considered verified.
 */
export function generateInvariantPropertyTest(
  invariant: InvariantSpec,
  entity: EntitySpec,
): string {
  const pascal = toPascalCase(invariant.name);
  const entityPascal = toPascalCase(invariant.entity);
  const cases = deriveCases(invariant, entity);

  if (cases.unrecognized || cases.validCases.length === 0) {
    return `// ============================================================
// PROPERTY TEST: invariant:${invariant.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/invariants.yaml
// ============================================================
import { describe, it } from 'vitest';

/**
 * Auto-derivation could not recognise the rule pattern:
 *   "${invariant.rule}"
 *
 * Replace the skip with concrete valid/invalid cases. The shape is:
 *
 *   const validCases: ${entityPascal}[] = [ ... ];
 *   const invalidCases: ${entityPascal}[] = [ ... ];
 *
 *   for (const v of validCases) expect(validate${pascal}(v)).toBeNull();
 *   for (const v of invalidCases) expect(validate${pascal}(v)).not.toBeNull();
 */
describe('invariant: ${invariant.name}', () => {
  it.skip('TODO: provide valid/invalid cases for "${invariant.rule}"', () => {
    // No-op placeholder; remove this skip and add cases above.
  });
});
`;
  }

  return `// ============================================================
// PROPERTY TEST: invariant:${invariant.name}
// Edit Zone: editable — generated once, safe to modify
// Source: system/invariants.yaml
// ============================================================
import { describe, expect, it } from 'vitest';
import { validate${pascal} } from '../invariants/${invariant.name}.js';
import type { ${entityPascal} } from '../entities/${invariant.entity}.js';

/**
 * Rule: ${invariant.rule}
 * Derived field: ${cases.field ?? '(none)'}
 *
 * Cases below were generated automatically by the rule-pattern
 * recogniser. They cover the boundary values for the constraint:
 * if validate${pascal} returns null for an invalid case, OR
 * a non-null violation for a valid case, the test fails — meaning
 * the validator body is wrong even though the call site is present.
 */
const validCases: ${entityPascal}[] = [
  ${cases.validCases.join(',\n  ')},
];

const invalidCases: ${entityPascal}[] = [
  ${cases.invalidCases.join(',\n  ')},
];

describe('invariant: ${invariant.name}', () => {
  for (const [i, value] of validCases.entries()) {
    it(\`returns null for valid case #\${i}\`, () => {
      expect(validate${pascal}(value)).toBeNull();
    });
  }
  for (const [i, value] of invalidCases.entries()) {
    it(\`returns violation for invalid case #\${i}\`, () => {
      const v = validate${pascal}(value);
      expect(v).not.toBeNull();
      expect(v?.invariant).toBe('${invariant.name}');
    });
  }
});
`;
}
