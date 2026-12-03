# ADR-011: Policy Evaluation Semantics

## Status
Accepted (0.9.0)

## Context
Policies are declared in YAML (`effect`, `conditions` with `field`/`operator`/`value`) and referenced by capabilities. Before 0.9.0 they were evaluated differently, or not at all, depending on the launch path. `sysmara start` ignored them. Scaffolded deny policies always forbade. `resource.*` was never loaded, so resource deny policies never fired. `neq`/`not_in` held on absent data, so a deny on unloaded data blocked everyone. Agents need one written set of rules to predict what a policy does.

## Decision
`src/runtime/policy-enforcement.ts` is the only evaluator, used by `sysmara start` and generated handlers alike. Spec-level facts (which policies apply, what counts as a reference, which paths a condition reads) live in `src/model/policy-paths.ts` and are shared with diagnostics.

### Combination
- A policy matches when all of its conditions hold. A policy with no conditions matches.
- **Deny wins.** Any matching `deny` policy forbids the request.
- **Allows are OR-ed.** If the capability lists at least one `allow` policy, at least one must match.
- **No policies means open.**
- **Fail closed.** A policy name the capability lists but nobody declares becomes a deny-all policy (`undeclaredPolicy`). An unknown operator never matches. The schema rejects unknown operators in YAML, so this applies to programmatic specs.
- The policy's `capabilities` list and `actor` field are descriptive (graph, docs, scaffold comments). Enforcement follows the capability's `policies` list, and `actor` is not evaluated. Actor restrictions belong in conditions (`has_role`, `actor.*`).

### References
Condition fields and string values are dotted paths. `actor.*`/`caller.*`/`user.*` resolve against the actor (`id`, `role`/`roles` → role list, anything else → attributes). `input.*`, `params.*`, `query.*`, `request.*` and `resource.*` resolve against the request context, and `action` is the capability name. A bare field resolves against the actor. A value is a reference when it is such a dotted path, and that holds for every comparing operator (`eq`, `neq`, `in`, `not_in`). In `in`/`not_in`, a reference resolving to an array is flattened into the list. `is_owner` compares the field (normally `actor.id`) with the owner field named by `value` on the loaded record (`resource.author_id`, or bare `author_id` as shorthand).

### Absent values
A path resolving to `undefined` or `null` makes a condition false for every operator except `exists: false`. That includes `neq` and `not_in`, and a `not_in` with an absent referenced value. An absent referenced `in` value contributes nothing. So allow conditions on absent data never grant, and deny conditions on absent data never fire.

### Boolean normalization
Equality treats `true` ≡ `1` ≡ `'true'` and `false` ≡ `0` ≡ `'false'`, because SQLite and MySQL store booleans as integers and YAML policy values are strings.

### Order of checks
For operations on an existing record (read, update, delete, transition, associate, dissociate) the handler loads the record by the id parameter (ADR-009) **before** evaluating policies and exposes it as `resource`. Policies run before existence or input is reported: load → policies (403) → missing id (400) → missing record (404) → input validation (400). An unauthorized actor cannot probe which ids exist. The one exception is a deny policy that depends on the record's own data. Create and list have no record. Only the target row itself is loaded, so relation paths (`resource.workspace.owner_id`) are absent.

### Association scoping
On associate, the link row's owner foreign key (`<owner>_id`) is set from the route id the policies were checked against, never from the body. On dissociate, the link row named by the body `id` must belong to the route's owner record. Otherwise the result is 404, so an actor authorized on one record cannot remove another record's links.

### Coverage limits: AX702
AX702 (warning) reports `resource.*` paths that can never be loaded: on create/list, on routes without an id parameter (and no `id` input), and relation paths. It does not evaluate conditions or prove a policy correct. It cannot see values computed in hand-written handlers, and it skips custom capabilities.

### Actor identity is trusted input
The default actor extractor (`headerActorExtractor`, used by `sysmara start` and the generated server) reads `X-Actor-Id`/`X-Actor-Roles` and trusts the client. It is a development default. Production deployments must put an authenticating proxy in front of it or pass their own `actorExtractor`, and the documentation and CLI output must say so wherever the default is used.

## Consequences
- The same spec authorizes the same way in every launch path, and the rules can be stated in one page of docs.
- Fail-closed choices can make capabilities unreachable after a typo in a policy name. This is visible as 403 `Policy violation: <name>` and in diagnostics.
- An extra read per record operation, which is acceptable for correctness.
- Policy semantics are now a contract. Changing any rule above is a behaviour change that needs a CHANGELOG `Changed` entry.

## Alternatives considered
- **First-match / ordered policy evaluation.** Order-dependent and harder for agents to reason about locally. Rejected for deny-wins plus OR-ed allows.
- **Treat absent values as non-equal (`neq` true).** This was the old behaviour. A deny on unloaded data fired for everyone, and an allow on it could grant. Rejected.
- **Load relations for `resource.a.b` paths.** Needs a query planner and N+1 control. Deferred. AX702 flags these paths instead.
- **Report 404 before 403.** Leaks record existence. Rejected.
