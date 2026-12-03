/**
 * @module diagnostics/rules/references
 *
 * AX2xx — cross-references that do not resolve.
 */

import type { SystemSpecs, Diagnostic } from '../../types/index.js';
import { diag, nameSet } from './helpers.js';

/**
 * Validates that all cross-references between specification items resolve to
 * defined targets (AX2xx).
 *
 * Covers the following reference paths:
 * - AX201: Capability -> Entity
 * - AX202: Capability -> Policy
 * - AX203: Capability -> Invariant
 * - AX204: Policy -> Capability
 * - AX205: Invariant -> Entity
 * - AX206: Flow trigger -> Capability
 * - AX207: Flow step action -> Capability
 * - AX208: Module -> Entity
 * - AX209: Module -> Capability
 * - AX210: Flow step compensation -> Capability
 *
 * @param specs - The system specifications to validate.
 * @returns An array of error diagnostics for every unresolved reference found.
 */
export function checkReferences(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  const entityNames = nameSet(specs.entities);
  const capabilityNames = nameSet(specs.capabilities);
  const policyNames = nameSet(specs.policies);
  const invariantNames = nameSet(specs.invariants);

  // AX201: Capability references undefined entity
  for (const cap of specs.capabilities) {
    for (const entityRef of cap.entities) {
      if (!entityNames.has(entityRef)) {
        results.push(
          diag(
            'AX201',
            'error',
            `Capability '${cap.name}' references undefined entity '${entityRef}'`,
            'capabilities',
            `capabilities.${cap.name}.entities`,
            `Define entity '${entityRef}' or fix the reference`,
          ),
        );
      }
    }
  }

  // AX202: Capability references undefined policy
  for (const cap of specs.capabilities) {
    for (const policyRef of cap.policies) {
      if (!policyNames.has(policyRef)) {
        results.push(
          diag(
            'AX202',
            'error',
            `Capability '${cap.name}' references undefined policy '${policyRef}'`,
            'capabilities',
            `capabilities.${cap.name}.policies`,
            `Define policy '${policyRef}' or fix the reference`,
          ),
        );
      }
    }
  }

  // AX203: Capability references undefined invariant
  for (const cap of specs.capabilities) {
    for (const invRef of cap.invariants) {
      if (!invariantNames.has(invRef)) {
        results.push(
          diag(
            'AX203',
            'error',
            `Capability '${cap.name}' references undefined invariant '${invRef}'`,
            'capabilities',
            `capabilities.${cap.name}.invariants`,
            `Define invariant '${invRef}' or fix the reference`,
          ),
        );
      }
    }
  }

  // AX204: Policy references undefined capability
  for (const policy of specs.policies) {
    for (const capRef of policy.capabilities) {
      if (!capabilityNames.has(capRef)) {
        results.push(
          diag(
            'AX204',
            'error',
            `Policy '${policy.name}' references undefined capability '${capRef}'`,
            'policies',
            `policies.${policy.name}.capabilities`,
            `Define capability '${capRef}' or fix the reference`,
          ),
        );
      }
    }
  }

  // AX205: Invariant references undefined entity
  for (const inv of specs.invariants) {
    if (!entityNames.has(inv.entity)) {
      results.push(
        diag(
          'AX205',
          'error',
          `Invariant '${inv.name}' references undefined entity '${inv.entity}'`,
          'invariants',
          `invariants.${inv.name}.entity`,
          `Define entity '${inv.entity}' or fix the reference`,
        ),
      );
    }
  }

  // AX206: Flow references undefined capability (trigger)
  for (const flow of specs.flows) {
    if (!capabilityNames.has(flow.trigger)) {
      results.push(
        diag(
          'AX206',
          'error',
          `Flow '${flow.name}' references undefined capability '${flow.trigger}' as trigger`,
          'flows',
          `flows.${flow.name}.trigger`,
          `Define capability '${flow.trigger}' or fix the trigger reference`,
        ),
      );
    }
  }

  // AX207: Flow step references undefined capability/action
  for (const flow of specs.flows) {
    for (const step of flow.steps) {
      if (!capabilityNames.has(step.action)) {
        results.push(
          diag(
            'AX207',
            'error',
            `Flow '${flow.name}' step '${step.name}' references undefined capability/action '${step.action}'`,
            'flows',
            `flows.${flow.name}.steps.${step.name}.action`,
            `Define capability '${step.action}' or fix the step action reference`,
          ),
        );
      }
    }
  }

  // AX208: Module lists undefined entity
  for (const mod of specs.modules) {
    for (const entityRef of mod.entities) {
      if (!entityNames.has(entityRef)) {
        results.push(
          diag(
            'AX208',
            'error',
            `Module '${mod.name}' lists undefined entity '${entityRef}'`,
            'modules',
            `modules.${mod.name}.entities`,
            `Define entity '${entityRef}' or remove it from the module`,
          ),
        );
      }
    }
  }

  // AX209: Module lists undefined capability
  for (const mod of specs.modules) {
    for (const capRef of mod.capabilities) {
      if (!capabilityNames.has(capRef)) {
        results.push(
          diag(
            'AX209',
            'error',
            `Module '${mod.name}' lists undefined capability '${capRef}'`,
            'modules',
            `modules.${mod.name}.capabilities`,
            `Define capability '${capRef}' or remove it from the module`,
          ),
        );
      }
    }
  }

  // AX210: Flow step compensation references undefined capability. The
  // executor runs the compensation of every completed step when a later step
  // fails with onFailure "compensate", so an unknown compensation never runs.
  for (const flow of specs.flows) {
    for (const step of flow.steps) {
      if (step.compensation && !capabilityNames.has(step.compensation)) {
        results.push(
          diag(
            'AX210',
            'error',
            `Flow '${flow.name}' step '${step.name}' references undefined compensation capability '${step.compensation}'`,
            'flows',
            `flows.${flow.name}.steps.${step.name}.compensation`,
            `Define capability '${step.compensation}' or fix the step compensation reference`,
          ),
        );
      }
    }
  }

  return results;
}
