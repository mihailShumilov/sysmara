/**
 * @module diagnostics/rules/consistency
 *
 * AX6xx — contradictory module dependency declarations.
 */

import type { SystemSpecs, Diagnostic } from '../../types/index.js';
import { diag } from './helpers.js';

/**
 * Checks for internal consistency issues within module dependency declarations
 * (AX6xx).
 *
 * Checks for:
 * - AX601: A module lists the same dependency in both `allowedDependencies`
 *   and `forbiddenDependencies`.
 * - AX602: A module lists itself in its own `allowedDependencies` or
 *   `forbiddenDependencies` (self-reference).
 *
 * @param specs - The system specifications to validate.
 * @returns An array of error diagnostics for every consistency violation found.
 */
export function checkConsistency(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];

  for (const mod of specs.modules) {
    // AX601: Module forbidden and allowed deps overlap
    const overlap = mod.allowedDependencies.filter((d) =>
      mod.forbiddenDependencies.includes(d),
    );
    for (const dep of overlap) {
      results.push(
        diag(
          'AX601',
          'error',
          `Module '${mod.name}' lists '${dep}' in both allowedDependencies and forbiddenDependencies`,
          'modules',
          `modules.${mod.name}`,
          `Remove '${dep}' from either allowedDependencies or forbiddenDependencies`,
        ),
      );
    }

    // AX602: Self-referencing module dependency
    if (mod.allowedDependencies.includes(mod.name)) {
      results.push(
        diag(
          'AX602',
          'error',
          `Module '${mod.name}' lists itself as an allowed dependency`,
          'modules',
          `modules.${mod.name}.allowedDependencies`,
          `Remove self-reference from allowedDependencies`,
        ),
      );
    }
    if (mod.forbiddenDependencies.includes(mod.name)) {
      results.push(
        diag(
          'AX602',
          'error',
          `Module '${mod.name}' lists itself as a forbidden dependency`,
          'modules',
          `modules.${mod.name}.forbiddenDependencies`,
          `Remove self-reference from forbiddenDependencies`,
        ),
      );
    }
  }

  return results;
}
