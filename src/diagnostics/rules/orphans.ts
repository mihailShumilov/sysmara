/**
 * @module diagnostics/rules/orphans
 *
 * AX4xx — entities, capabilities and policies not attached to anything.
 */

import type { SystemSpecs, Diagnostic } from '../../types/index.js';
import { diag, nameSet } from './helpers.js';

/**
 * Detects orphaned specification items that are defined but not meaningfully
 * connected to the rest of the system (AX4xx).
 *
 * Checks for:
 * - AX401: Entities not assigned to any module.
 * - AX402: Capabilities not assigned to any module.
 * - AX403: Policies that do not govern any valid (defined) capability.
 * - AX404: Invariants that reference a non-existent entity.
 *
 * @param specs - The system specifications to validate.
 * @returns An array of warning diagnostics for every orphaned item found.
 */
export function checkOrphans(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  const entityNames = nameSet(specs.entities);
  const capabilityNames = nameSet(specs.capabilities);

  // Collect all entities and capabilities assigned to modules
  const assignedEntities = new Set<string>();
  const assignedCapabilities = new Set<string>();
  for (const mod of specs.modules) {
    for (const e of mod.entities) assignedEntities.add(e);
    for (const c of mod.capabilities) assignedCapabilities.add(c);
  }

  // AX401: Entity not assigned to any module
  for (const entity of specs.entities) {
    if (!assignedEntities.has(entity.name)) {
      results.push(
        diag(
          'AX401',
          'warning',
          `Entity '${entity.name}' is not assigned to any module`,
          'entities',
          `entities.${entity.name}`,
          `Add this entity to a module definition`,
        ),
      );
    }
  }

  // AX402: Capability not assigned to any module
  for (const cap of specs.capabilities) {
    if (!assignedCapabilities.has(cap.name)) {
      results.push(
        diag(
          'AX402',
          'warning',
          `Capability '${cap.name}' is not assigned to any module`,
          'capabilities',
          `capabilities.${cap.name}`,
          `Add this capability to a module definition`,
        ),
      );
    }
  }

  // AX403: Policy doesn't govern any valid capability
  for (const policy of specs.policies) {
    const hasValidCap = policy.capabilities.some((c) => capabilityNames.has(c));
    if (!hasValidCap) {
      results.push(
        diag(
          'AX403',
          'warning',
          `Policy '${policy.name}' does not govern any valid capability`,
          'policies',
          `policies.${policy.name}.capabilities`,
          `Add valid capability references to this policy or remove it`,
        ),
      );
    }
  }

  // AX404: Invariant references non-existent entity
  for (const inv of specs.invariants) {
    if (!entityNames.has(inv.entity)) {
      results.push(
        diag(
          'AX404',
          'warning',
          `Invariant '${inv.name}' references non-existent entity '${inv.entity}'`,
          'invariants',
          `invariants.${inv.name}.entity`,
          `Define entity '${inv.entity}' or update the invariant`,
        ),
      );
    }
  }

  return results;
}
