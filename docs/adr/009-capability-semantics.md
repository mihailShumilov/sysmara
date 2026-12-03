# ADR-009: Capability Semantics Resolution

## Status
Accepted (0.9.0)

## Context
A capability spec names *what* the system can do (`publish_post`), but serving it needs *how*: an operation kind (create, read, list, update, delete, transition, associate, dissociate, custom), an HTTP route, the record the route identifies, and for state changes the field and value written. Before 0.9.0 this was derived from the capability name in several places (`sysmara start`, the scaffold, the generated server, `SysmaraORM.capability()`), and the copies had drifted: the same spec could be routed, authorized and persisted differently depending on how the app was launched. Associations were routed under the join entity (`POST /post_tags/:id/tag`) and wrote rows into the wrong table. Name-based inference is also invisible to agents reading the specs: nothing in the YAML says that `ban_user` is a `PATCH` that sets `status: banned`.

## Decision

### One resolver
`resolveCapability(cap, specs)` in `src/model/capability-semantics.ts` is the only place that turns a capability spec into semantics (`ResolvedCapability`: operation, route, transition, association, idParam, origin). Every consumer goes through it: `buildWiring` (and so `sysmara start` and generated apps, see ADR-010), the scaffold, diagnostics, and `SysmaraORM.capability()`. Re-deriving verbs from names anywhere else is a defect.

### Explicit spec fields win over inference
Capabilities may declare `operation`, `route` (`method`, `path`) and `transition` (`field`, `to`). Each declared field overrides inference independently. A declared `transition` implies `operation: transition`. When a declared operation disagrees with the verb rule the name matches, the route comes from the default shape of the declared operation, not from the rule. Inference exists for convenience; the explicit fields are the contract, and diagnostics nudge towards them (AX703).

### Verb inference is data
Inference is the ordered `VERB_RULES` table: each row lists name prefixes (with trailing underscore), the operation, the HTTP method, a route shape (`collection` → `/<plural>`, `item` → `/<plural>/:id`, `item-verb` → `/<plural>/:id/<verb>`) and, for transitions, the target value. The first matching row wins, so order is significant (`get_all_` before `get_`). A name matching no row is `custom`. Transitions write `status` (`DEFAULT_TRANSITION_FIELD`). Adding a verb is a one-row change, covered by the characterization tests for verb and route inference. The table is exported so tools and docs can render it instead of restating it.

### Origin is recorded per field
The resolver records whether each resolved field (operation, route, transition) came from the spec or was inferred. In 0.9.0-0 there was a single `origin` flag, `spec` when any of the three fields was declared. That flag misreports a capability that declares only `route`, whose operation is still inferred, and agents and `sysmara explain` need to see which parts are spec-backed. Additive changes to `ResolvedCapability` are compatible. Removing or retyping the existing `origin` field needs the usual CHANGELOG entry.

### The id parameter rule
The route parameter naming the target record (`resolveIdParam`) is, in order: `:id` if present; the only parameter if there is exactly one (`/p/:slug`); `:<entity>_id` of the target entity (the owner for associations). Otherwise there is none, and handlers fall back to a body `id` (never for associate/dissociate, whose body `id` names the link row). Inferred routes always use `:id`.

### Association owner and link
Associate/dissociate capabilities work with two entities: the **owner**, whose record the route `:id` names, which is loaded as `resource` for policies and gives the route its base path (`tag_post` → `/posts/:id/tag`), and the **link**, whose rows are inserted or deleted (`post_tag`). `resolveAssociation` picks the owner from, in order: the entity named by the capability's subject after the verb; the first entity that refers to none of the others (by name, or by a `<other>_id` field); the first entity that is not a join entity (one referring to two or more of the others); the first entity. The link is a join entity among the others, else one referring to the owner, else the first other entity, else the owner itself.

This heuristic is a stopgap. An explicit `association: { owner, link }` capability field is the intended long-term form, following the same "explicit wins" rule. It is not part of 0.9.0.

### AX7xx: route and semantics diagnostics
- **AX701** (error): two capabilities resolve to the same method and path (parameter names and trailing slashes ignored, `routeKey`), or a capability shadows a built-in route (`/health`, `/_sysmara/routes`). `sysmara start` refuses to serve specs with diagnostic errors.
- **AX702** (warning): a policy condition reads a `resource.*` path that can never be loaded (see ADR-011).
- **AX703** (warning): a capability resolves to `custom` without declaring `operation`. It is not auto-served (501) until its handler is written. Declaring `operation: custom` acknowledges this.
- **AX704** (warning): a record operation's explicit route has several parameters and none qualifies under the id parameter rule.

## Consequences
- The same spec is routed, authorized and persisted the same way by every launch path.
- Agents can make semantics explicit and stable by adding three optional fields, without renaming capabilities.
- Changing `VERB_RULES` changes routes for every project relying on inference. Rule changes need a CHANGELOG entry and are breaking when they reroute an existing name.
- The association heuristic can still choose wrongly for unusual entity sets. The fix for users today is an explicit `route` (and `operation`), and later the `association` field.
- `custom` capabilities are never guessed into a read. They answer 501 until implemented.

## Alternatives considered
- **Require explicit `operation`/`route` on every capability.** Most verifiable, but it breaks every existing spec and makes simple CRUD verbose. Rejected for now. AX703 covers the case where inference produces nothing.
- **Keep inference inside each consumer and share only helper functions.** This is the state that drifted. Rejected.
- **Regex or naming-convention plugins for verbs.** Premature (ADR-008, plugin system). A data table gives most of the benefit without an extension point.
