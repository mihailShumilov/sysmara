/**
 * @module diagnostics/rules/routes
 *
 * AX7xx — capability route collisions, unevaluable policy conditions and
 * custom capabilities that are not auto-served.
 */

import type { SystemSpecs, Diagnostic } from '../../types/index.js';
import { resolveCapability, routeKey, routeParams } from '../../model/capability-semantics.js';
import { conditionResourcePaths, targetsExistingRecord } from '../../runtime/policy-enforcement.js';
import { diag } from './helpers.js';

/** Routes every SysmaraServer registers itself (see runtime/server.ts). */
const BUILT_IN_ROUTES: readonly { method: 'GET'; path: string; name: string }[] = [
  { method: 'GET', path: '/health', name: 'system:health' },
  { method: 'GET', path: '/_sysmara/routes', name: 'system:routes' },
];

/**
 * Checks the HTTP routes capabilities resolve to (AX7xx).
 *
 * - AX701: Two capabilities resolve to the same method and path (path
 *   parameter names are ignored), or a capability shadows a built-in route.
 *   Only one of them would be reachable.
 *
 * @param specs - The system specifications to validate.
 * @returns An array of error diagnostics, one per colliding capability.
 */
export function checkRoutes(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  const owners = new Map<string, string>();
  for (const route of BUILT_IN_ROUTES) {
    owners.set(routeKey(route), route.name);
  }

  for (const cap of specs.capabilities) {
    const { route } = resolveCapability(cap, specs);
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
 * @returns Warning diagnostics, one per unevaluable path per capability.
 */
export function checkPolicyEvaluability(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  const policies = new Map(specs.policies.map((p) => [p.name, p]));

  for (const cap of specs.capabilities) {
    const resolved = resolveCapability(cap, specs);
    // Custom capabilities are not auto-served (501); their hand-written handlers load what they need.
    if (resolved.operation === 'custom') continue;
    const operation = resolved.operation;
    const loadsRecord = targetsExistingRecord(operation);
    // The target id is the route's id parameter, else a body `id` (not for associate/dissociate).
    const hasIdSource =
      resolved.idParam !== undefined ||
      (operation !== 'associate' && operation !== 'dissociate' && cap.input.some((f) => f.name === 'id'));
    const entity = resolved.association?.owner ?? cap.entities[0] ?? 'the target entity';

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
            message = `${subject}, but its route ${resolved.route.method} ${resolved.route.path} has no ':id' parameter${operation === 'associate' || operation === 'dissociate' ? '' : " and its input has no 'id' field"}, so no ${entity} is loaded and it is always absent`;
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
 * @returns Warning diagnostics, one per such capability, in capability order.
 */
export function checkCustomCapabilities(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  for (const cap of specs.capabilities) {
    if (cap.operation !== undefined || resolveCapability(cap, specs).operation !== 'custom') continue;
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
 * @returns Warning diagnostics, one per such capability, in capability order.
 */
export function checkRecordRouteParams(specs: SystemSpecs): Diagnostic[] {
  const results: Diagnostic[] = [];
  for (const cap of specs.capabilities) {
    if (cap.route === undefined) continue;
    const resolved = resolveCapability(cap, specs);
    if (!targetsExistingRecord(resolved.operation) || resolved.idParam !== undefined) continue;
    const params = routeParams(resolved.route.path);
    if (params.length < 2) continue;
    const entity = resolved.association?.owner ?? cap.entities[0] ?? 'entity';
    results.push(
      diag(
        'AX704',
        'warning',
        `Capability '${cap.name}' is a ${resolved.operation} operation, but none of the parameters of its route ${resolved.route.method} ${resolved.route.path} (${params.map((p) => `:${p}`).join(', ')}) names the ${entity} it targets`,
        `capability:${cap.name}`,
        'route',
        `Name the parameter that identifies the ${entity} ':id' or ':${entity}_id' in the route of '${cap.name}'`,
      ),
    );
  }
  return results;
}
