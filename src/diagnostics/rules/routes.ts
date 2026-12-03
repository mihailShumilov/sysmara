/**
 * @module diagnostics/rules/routes
 *
 * AX7xx — capability route collisions, unevaluable policy conditions and
 * custom capabilities that are not auto-served.
 */

import type { CapabilitySpec, SystemSpecs, Diagnostic } from '../../types/index.js';
import { indexEntities, resolveCapability, routeKey, routeParams } from '../../model/capability-semantics.js';
import type { ResolvedCapability } from '../../model/capability-semantics.js';
import { conditionResourcePaths, targetsExistingRecord } from '../../model/policy-paths.js';
import { diag } from './helpers.js';

/** Routes every SysmaraServer registers itself (see runtime/server.ts). */
const BUILT_IN_ROUTES: readonly { method: 'GET'; path: string; name: string }[] = [
  { method: 'GET', path: '/health', name: 'system:health' },
  { method: 'GET', path: '/_sysmara/routes', name: 'system:routes' },
];

/** The resolved semantics of each capability spec (keyed by spec object, so duplicate names stay distinct). */
export type ResolvedCapabilities = ReadonlyMap<CapabilitySpec, ResolvedCapability>;

/**
 * Resolves every capability once, with one shared entity index, so the AX7xx
 * checks of a diagnostics run share the result and stay linear in the spec size.
 *
 * @param specs - The system specifications.
 * @returns Each capability's resolved semantics.
 */
export function resolveAllCapabilities(specs: Pick<SystemSpecs, 'capabilities' | 'entities'>): ResolvedCapabilities {
  const entityIndex = indexEntities(specs);
  const resolved = new Map<CapabilitySpec, ResolvedCapability>();
  for (const cap of specs.capabilities) resolved.set(cap, resolveCapability(cap, specs, entityIndex));
  return resolved;
}

/** The resolution of `cap`, from `resolved` when present. */
function resolvedOf(cap: CapabilitySpec, specs: SystemSpecs, resolved: ResolvedCapabilities): ResolvedCapability {
  return resolved.get(cap) ?? resolveCapability(cap, specs);
}

/**
 * Checks the HTTP routes capabilities resolve to (AX7xx).
 *
 * - AX701: Two capabilities resolve to the same method and path (path
 *   parameter names are ignored), or a capability shadows a built-in route.
 *   Only one of them would be reachable.
 *
 * @param specs - The system specifications to validate.
 * @param resolved - The capabilities' resolved semantics ({@link resolveAllCapabilities}); computed when omitted.
 * @returns An array of error diagnostics, one per colliding capability.
 */
export function checkRoutes(
  specs: SystemSpecs,
  resolved: ResolvedCapabilities = resolveAllCapabilities(specs),
): Diagnostic[] {
  const results: Diagnostic[] = [];
  const owners = new Map<string, string>();
  for (const route of BUILT_IN_ROUTES) {
    owners.set(routeKey(route), route.name);
  }

  for (const cap of specs.capabilities) {
    const { route } = resolvedOf(cap, specs, resolved);
    const key = routeKey(route);
    const owner = owners.get(key);
    if (owner === undefined) {
      owners.set(key, cap.name);
      continue;
    }
    const builtIn = owner.startsWith('system:');
    results.push(
      diag(
        'AX701',
        'error',
        builtIn
          ? `Capability '${cap.name}' resolves to ${route.method} ${route.path}, which is the built-in route '${owner}'`
          : `Capabilities '${owner}' and '${cap.name}' both resolve to ${route.method} ${route.path}`,
        `capability:${cap.name}`,
        'route',
        `Declare an explicit 'route' (or 'operation') on '${cap.name}' so it no longer collides`,
      ),
    );
  }

  return results;
}

/**
 * Checks policy conditions that can never be evaluated at runtime (AX702).
 *
 * Only the target record of the capability's primary entity is loaded as
 * `resource`, and only for operations that act on an existing record
 * (read/update/delete/transition/associate/dissociate). Custom capabilities
 * are skipped: their handlers are hand-written (see AX703). A `resource.*`
 * path is therefore always absent when:
 * - the capability is a create or list operation (no record is loaded),
 * - the route has no id parameter (`:id`, its only parameter or
 *   `:<entity>_id`) and the input has no `id` field (no target id, so nothing
 *   is loaded), or
 * - the path is a relation path — more than one segment after `resource.`
 *   (e.g. `resource.workspace.owner_id`), since related rows are not loaded.
 *
 * Absent values make conditions false (except `exists: false`), so such an
 * allow policy never grants access and such a deny policy never fires.
 * Each (policy, capability, path) is reported once, in capability order.
 *
 * @param specs - The system specifications to validate.
 * @param resolved - The capabilities' resolved semantics ({@link resolveAllCapabilities}); computed when omitted.
 * @returns Warning diagnostics, one per unevaluable path per capability.
 */
export function checkPolicyEvaluability(
  specs: SystemSpecs,
  resolved: ResolvedCapabilities = resolveAllCapabilities(specs),
): Diagnostic[] {
  const results: Diagnostic[] = [];
  const policies = new Map(specs.policies.map((p) => [p.name, p]));

  for (const cap of specs.capabilities) {
    const semantics = resolvedOf(cap, specs, resolved);
    // Custom capabilities are not auto-served (501); their hand-written handlers load what they need.
    if (semantics.operation === 'custom') continue;
    const operation = semantics.operation;
    const loadsRecord = targetsExistingRecord(operation);
    // The target id is the route's id parameter, else a body `id` (not for associate/dissociate).
    const hasIdSource =
      semantics.idParam !== undefined ||
      (operation !== 'associate' && operation !== 'dissociate' && cap.input.some((f) => f.name === 'id'));
    const entity = semantics.association?.owner ?? cap.entities[0] ?? 'the target entity';

    for (const policyName of cap.policies) {
      const policy = policies.get(policyName);
      if (policy === undefined) continue;
      const seen = new Set<string>();
      for (const condition of policy.conditions) {
        for (const path of conditionResourcePaths(condition)) {
          if (seen.has(path)) continue;
          const subject = `Policy '${policy.name}' reads '${path}' on capability '${cap.name}'`;
          let message: string;
          let suggestion: string;
          if (!loadsRecord) {
            message = `${subject}, but '${cap.name}' is a ${operation} operation that loads no record, so it is always absent`;
            suggestion = `Use 'input.*', 'params.*', 'query.*' or 'actor.*' instead, or remove '${policy.name}' from '${cap.name}'. An allow condition on an absent value never matches; a deny condition never fires`;
          } else if (!hasIdSource) {
            message = `${subject}, but its route ${semantics.route.method} ${semantics.route.path} has no ':id' parameter${operation === 'associate' || operation === 'dissociate' ? '' : " and its input has no 'id' field"}, so no ${entity} is loaded and it is always absent`;
            suggestion = `Declare a route with ':id' identifying the ${entity} (e.g. '/${entity}s/:id/...'), or check the value in the handler`;
          } else if (path.split('.').length > 2) {
            message = `${subject}, but it is a relation path — only the ${entity} row itself is loaded, so it is always absent`;
            suggestion = `Store the value on '${entity}' itself and reference 'resource.<field>', or enforce the check in the handler`;
          } else {
            continue;
          }
          seen.add(path);
          results.push(diag('AX702', 'warning', message, `policy:${policy.name}`, `capabilities.${cap.name}.policies`, suggestion));
        }
      }
    }
  }

  return results;
}

/**
 * Reports custom capabilities that are not auto-served (AX703, warning).
 *
 * A capability whose name matches no verb rule and that declares no
 * `operation` resolves to `custom`: there is no generic behaviour to infer,
 * so `sysmara start` answers 501 NOT_IMPLEMENTED for it and the scaffold
 * generates a TODO handler that does the same. Declaring `operation: custom`
 * acknowledges this and silences the warning.
 *
 * @param specs - The system specifications to validate.
 * @param resolved - The capabilities' resolved semantics ({@link resolveAllCapabilities}); computed when omitted.
 * @returns Warning diagnostics, one per such capability, in capability order.
 */
export function checkCustomCapabilities(
  specs: SystemSpecs,
  resolved: ResolvedCapabilities = resolveAllCapabilities(specs),
): Diagnostic[] {
  const results: Diagnostic[] = [];
  for (const cap of specs.capabilities) {
    if (cap.operation !== undefined || resolvedOf(cap, specs, resolved).operation !== 'custom') continue;
    results.push(
      diag(
        'AX703',
        'warning',
        `Capability '${cap.name}' matches no verb rule and declares no 'operation', so it is a custom capability: sysmara start answers 501 NOT_IMPLEMENTED for it until its handler is implemented`,
        `capability:${cap.name}`,
        'operation',
        `Declare 'operation' (create, read, list, update, delete, transition, associate or dissociate) on '${cap.name}' if it is one of these, or implement its handler and declare 'operation: custom'`,
      ),
    );
  }
  return results;
}

/**
 * Reports record operations whose explicit route has several parameters, none
 * of which names the target record (AX704, warning).
 *
 * The target id comes from `:id`, the only parameter, or `:<entity>_id` (see
 * `resolveIdParam` in model/capability-semantics). With several parameters
 * and none of these, no route parameter identifies the record: the handlers
 * fall back to a body `id` (none for associate/dissociate), so policies on
 * `resource.*` see nothing and the request is answered as if no id was given.
 *
 * @param specs - The system specifications to validate.
 * @param resolved - The capabilities' resolved semantics ({@link resolveAllCapabilities}); computed when omitted.
 * @returns Warning diagnostics, one per such capability, in capability order.
 */
export function checkRecordRouteParams(
  specs: SystemSpecs,
  resolved: ResolvedCapabilities = resolveAllCapabilities(specs),
): Diagnostic[] {
  const results: Diagnostic[] = [];
  for (const cap of specs.capabilities) {
    if (cap.route === undefined) continue;
    const semantics = resolvedOf(cap, specs, resolved);
    if (!targetsExistingRecord(semantics.operation) || semantics.idParam !== undefined) continue;
    const params = routeParams(semantics.route.path);
    if (params.length < 2) continue;
    const entity = semantics.association?.owner ?? cap.entities[0] ?? 'entity';
    results.push(
      diag(
        'AX704',
        'warning',
        `Capability '${cap.name}' is a ${semantics.operation} operation, but none of the parameters of its route ${semantics.route.method} ${semantics.route.path} (${params.map((p) => `:${p}`).join(', ')}) names the ${entity} it targets`,
        `capability:${cap.name}`,
        'route',
        `Name the parameter that identifies the ${entity} ':id' or ':${entity}_id' in the route of '${cap.name}'`,
      ),
    );
  }
  return results;
}
