/**
 * @module runtime/invariants
 * Runtime invariant checks, by name.
 *
 * A capability's wiring lists the runtime invariants of the record it writes
 * (`CapabilityWiring.invariants`). A generated app registers the validators of
 * its editable `app/invariants/<name>.ts` files by name in the generated
 * `app/generated/invariants-index.ts`, and every write handler calls
 * {@link checkInvariants} with the candidate record **before** writing it. An
 * invariant added to a capability in the specs is therefore enforced after the
 * next `sysmara build`, without regenerating the handler.
 *
 * `sysmara start` serves the specs without the app's code, so it has no
 * validators and checks no invariants; pass a registry to `createWiredHandler`
 * or `registerCapabilityRoutes` to check them there too.
 */

import { InvariantViolationError } from './errors.js';

/** What an invariant validator reports for a record that breaks it. */
export interface InvariantViolation {
  invariant: string;
  message: string;
  severity: 'error' | 'warning';
}

/** Validates one invariant: `null` when the record satisfies it. */
export type InvariantValidator = (record: Record<string, unknown>) => InvariantViolation | null;

/** Invariant validators by invariant name. */
export type InvariantRegistry = Readonly<Record<string, InvariantValidator>>;

/**
 * Checks a candidate record against the named invariants, in order.
 *
 * @param names - The invariants to check (`wiring.invariants`).
 * @param record - The record as it would be stored (for an update: the stored record with the changes applied).
 * @param registry - The validators by name.
 * @returns The warning-severity violations (the write may proceed; log or report them).
 * @throws InvariantViolationError (HTTP 422) for the first error-severity violation.
 * @throws Error when a named invariant has no validator (the generated files are
 *   out of date: run `sysmara build`). Fails closed: nothing is written.
 */
export function checkInvariants(
  names: readonly string[],
  record: Record<string, unknown>,
  registry: InvariantRegistry,
): InvariantViolation[] {
  const warnings: InvariantViolation[] = [];
  for (const name of names) {
    const validate = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (validate === undefined) {
      throw new Error(`No validator for invariant "${name}". Run "sysmara build" to regenerate app/generated/invariants-index.ts.`);
    }
    const violation = validate(record);
    if (violation === null) continue;
    if (violation.severity === 'warning') {
      warnings.push(violation);
      continue;
    }
    throw new InvariantViolationError(name, violation.message || `Invariant "${name}" is violated`);
  }
  return warnings;
}
