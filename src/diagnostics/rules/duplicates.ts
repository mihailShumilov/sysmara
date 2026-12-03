/**
 * @module diagnostics/rules/duplicates
 *
 * AX1xx — duplicate names within each spec category.
 */

import type { SystemSpecs, Diagnostic } from '../../types/index.js';
import { diag } from './helpers.js';

/**
 * Checks for duplicate names within each specification category (AX1xx).
 *
 * Iterates over entities, capabilities, policies, invariants, modules, and flows,
 * emitting an error diagnostic for every name that appears more than once within
 * the same category.
 *
 * @param specs - The system specifications to validate.
 * @returns An array of diagnostics for any duplicate names found (codes AX101--AX106).
 */
export function checkDuplicates(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];

  const checks: Array<{
    code: string;
    label: string;
    source: string;
    items: { name: string }[];
  }> = [
    { code: 'AX101', label: 'entity', source: 'entities', items: specs.entities },
    { code: 'AX102', label: 'capability', source: 'capabilities', items: specs.capabilities },
    { code: 'AX103', label: 'policy', source: 'policies', items: specs.policies },
    { code: 'AX104', label: 'invariant', source: 'invariants', items: specs.invariants },
    { code: 'AX105', label: 'module', source: 'modules', items: specs.modules },
    { code: 'AX106', label: 'flow', source: 'flows', items: specs.flows },
  ];

  for (const { code, label, source, items } of checks) {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.name)) {
        results.push(
          diag(
            code,
            'error',
            `Duplicate ${label} name '${item.name}'`,
            source,
            undefined,
            `Rename or remove the duplicate ${label} '${item.name}'`,
          ),
        );
      }
      seen.add(item.name);
    }
  }

  return results;
}
