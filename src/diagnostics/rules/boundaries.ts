/**
 * @module diagnostics/rules/boundaries
 *
 * AX3xx — module boundary violations and dependency cycles.
 */

import type { SystemSpecs, Diagnostic, ModuleSpec } from '../../types/index.js';
import { findCycles } from '../../shared/cycles.js';
import { diag, nameSet } from './helpers.js';

/**
 * Detects module boundary violations (AX3xx).
 *
 * Performs the following checks:
 * - AX301: A module lists the same dependency in both `allowedDependencies`
 *   and `forbiddenDependencies`.
 * - AX302: Circular dependencies exist in the module dependency graph.
 * - AX303: A module references an undefined module in its dependency lists.
 * - AX304: A capability uses an entity that belongs to a module outside
 *   the capability's own module boundary and not reachable via allowed dependencies.
 *
 * @param specs - The system specifications to validate.
 * @returns An array of error diagnostics for every boundary violation found.
 */
export function checkBoundaries(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  const moduleNames = nameSet(specs.modules);

  // Build a map of module -> allowed/forbidden dependencies
  const moduleMap = new Map<string, ModuleSpec>();
  for (const mod of specs.modules) {
    moduleMap.set(mod.name, mod);
  }

  // Build entity-to-module mapping
  const entityToModules = new Map<string, Set<string>>();
  for (const mod of specs.modules) {
    for (const entity of mod.entities) {
      let owners = entityToModules.get(entity);
      if (!owners) {
        owners = new Set();
        entityToModules.set(entity, owners);
      }
      owners.add(mod.name);
    }
  }

  for (const mod of specs.modules) {
    // AX301: Module depends on forbidden dependency
    for (const dep of mod.allowedDependencies) {
      if (mod.forbiddenDependencies.includes(dep)) {
        // This is handled by AX601, but also flag if a forbidden dep is actually used
      }
    }

    // Check all allowed dependencies for forbidden ones
    for (const dep of mod.allowedDependencies) {
      if (mod.forbiddenDependencies.includes(dep)) {
        results.push(
          diag(
            'AX301',
            'error',
            `Module '${mod.name}' depends on forbidden dependency '${dep}'`,
            'modules',
            `modules.${mod.name}.allowedDependencies`,
            `Remove '${dep}' from allowedDependencies or forbiddenDependencies`,
          ),
        );
      }
    }

    // AX303: Module depends on undefined module
    for (const dep of mod.allowedDependencies) {
      if (!moduleNames.has(dep)) {
        results.push(
          diag(
            'AX303',
            'error',
            `Module '${mod.name}' depends on undefined module '${dep}'`,
            'modules',
            `modules.${mod.name}.allowedDependencies`,
            `Define module '${dep}' or remove the dependency`,
          ),
        );
      }
    }

    for (const dep of mod.forbiddenDependencies) {
      if (!moduleNames.has(dep)) {
        results.push(
          diag(
            'AX303',
            'error',
            `Module '${mod.name}' references undefined module '${dep}' in forbiddenDependencies`,
            'modules',
            `modules.${mod.name}.forbiddenDependencies`,
            `Define module '${dep}' or remove the forbidden dependency reference`,
          ),
        );
      }
    }
  }

  // AX302: Module has circular dependency (DFS-based cycle detection)
  const cycles = detectCycles(specs.modules);
  for (const cycle of cycles) {
    results.push(
      diag(
        'AX302',
        'error',
        `Circular module dependency detected: ${cycle.join(' → ')}`,
        'modules',
        undefined,
        `Break the circular dependency between modules: ${cycle.join(', ')}`,
      ),
    );
  }

  // AX304: Capability uses entity outside module boundary
  for (const cap of specs.capabilities) {
    const capModule = cap.module;
    const mod = moduleMap.get(capModule);
    if (!mod) continue; // module not found — already flagged elsewhere

    for (const entityRef of cap.entities) {
      // Check if entity belongs to the capability's module
      if (mod.entities.includes(entityRef)) continue;

      // Entity is outside this module — check if the entity's owning module is an allowed dependency
      const owningModules = entityToModules.get(entityRef);
      if (!owningModules) continue; // entity not in any module — handled by orphan check

      let allowed = false;
      for (const owningMod of owningModules) {
        if (mod.allowedDependencies.includes(owningMod)) {
          allowed = true;
          break;
        }
      }

      if (!allowed) {
        results.push(
          diag(
            'AX304',
            'error',
            `Capability '${cap.name}' in module '${capModule}' uses entity '${entityRef}' which is outside its module boundary`,
            'capabilities',
            `capabilities.${cap.name}.entities`,
            `Add the entity's module to '${capModule}' allowedDependencies, or move the entity`,
          ),
        );
      }
    }
  }

  return results;
}

/**
 * Detects circular dependencies in the module dependency graph using
 * iterative depth-first search with an explicit recursion stack.
 *
 * Builds a directed graph from each module's `allowedDependencies` and
 * traverses it, recording any back-edges that form cycles.
 *
 * @param modules - The list of module specifications whose dependency
 *   graphs should be checked.
 * @returns An array of cycles, where each cycle is represented as an
 *   ordered array of module names ending with a repetition of the first
 *   name (e.g., `['A', 'B', 'A']`).
 */
function detectCycles(modules: ModuleSpec[]): string[][] {
  const edges = new Map(modules.map((m) => [m.name, m.allowedDependencies]));
  return findCycles(modules.map((m) => m.name), edges);
}
