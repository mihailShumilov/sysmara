# ADR-010: Contract Between Generated Code and the Runtime

## Status
Accepted (0.9.0)

## Context
A SysMARA app runs either through `sysmara start` (specs interpreted in memory) or as a generated app (`sysmara build` scaffolds `app/` and a server). Before 0.9.0 the scaffold inlined spec data (policies, required inputs, defaults, routes) into editable handler files. Editable files are written once and never overwritten (ADR-006), so a spec change after the first build silently diverged from what the app enforced: a new policy, a removed input, a new capability. The scaffold also carried its own copies of runtime logic, which disagreed with `sysmara start`.

## Decision

### Spec data lives in the regenerated zone, behaviour in editable files
`sysmara build` serializes the wiring into `app/generated/`, which is rewritten on every build:
- `wiring/capabilities/<capability>.ts`: one `wiring: CapabilityWiring` constant per capability (route, operation, idParam, entity and link entity, policies, required inputs, create defaults, create/update/association/list plans, output fields, transition);
- `wiring/policies.ts`: every declared policy by name, and `policySpec(name)`, which returns a deny-all policy for a name that is no longer declared;
- `wiring/index.ts`: all wirings by name and the route table in spec order;
- `handlers-index.ts`: every scaffolded handler module by capability name, and `registerCapabilities(server, orm)`.

Editable files (`app/capabilities/*`, `app/policies/*`, `app/services/*`, `app/server.ts`) import their spec data from the generated wiring and contain only behaviour. Changing policies, inputs, outputs, routes or adding a capability takes effect on the next build without touching editable files.

### `buildWiring` is the single producer
`buildWiring(specs)` (`src/model/wiring.ts`) resolves every capability through `resolveCapability` (ADR-009) and the plan builders (ADR-012). `sysmara start` serves its result directly (`registerCapabilityRoutes` → `createWiredHandler`), and `compileWiring` serializes the same object. Both launch paths therefore read identical data. Output is byte-stable (ADR-014): object keys in code-point order, routes in spec order, no timestamps.

### Generated code imports a stable set of `@sysmara/core` symbols
Generated and scaffolded files depend on the package root only, never on deep paths. The set is: `SysmaraServer`, `SysmaraORM`, `SysmaraRepository`, `resolveConfig`, `resolveSqliteConnection`, `parseSpecDirectory`, `headerActorExtractor`, `registerWiredHandlers`, `undeclaredPolicy`, `policyPermits`, `enforcePolicies`, `policyContextFor`, `authorizeRecord`, `authorizeOptionalRecord`, `validateRequiredInputs`, `pickWritableInput`, `pickAssociationInput`, `resolveDissociationId`, `parseListQuery`, `projectOutput`, `transitionUpdate`, `NotImplementedError`, `ValidationError`, and the types `CapabilityWiring`, `WiredRoute`, `CapabilityHandlerModule`, `RegisteredCapabilityRoute`, `HandlerContext`, `ActorContext`, `PolicySpec`, `PolicyEvaluationContext`, `DatabaseAdapterConfig`. These are public API under the compatibility rules: renaming or changing the signature of one breaks every generated app, including editable files that cannot be regenerated. The `CapabilityWiring` shape counts too, because editable handlers read its fields.

### Scaffold stamp and AX505
Every scaffolded editable file carries `// Scaffolded-By: @sysmara/core@<version>` (no timestamp). `SCAFFOLD_LAYOUT_VERSION` (`0.9.0`) names the release that introduced the current layout of editable files. It is bumped only when a release changes what editable files must look like, not on every release. `sysmara doctor` reports **AX505** (warning) for an editable file whose stamp predates the layout version, or that has no stamp, and links to the upgrading guide. Prereleases share their release's layout.

### Known limits (accepted for 0.9.0)
- **Operation changes need handler regeneration.** A handler's body shape depends on the operation (create vs. transition). Changing `operation`, or renaming a capability so a different verb rule applies, needs the editable handler to be deleted and rebuilt (or edited by hand). The wiring updates, but the body does not.
- **Stale files are not deleted.** Removing a capability leaves its editable handler and its generated wiring file in place. The generated index and handlers-index no longer reference them, so they are dead code, not behaviour.
- **Entity interfaces are frozen.** `app/entities/<entity>.ts` is editable and scaffolded once. Adding or removing entity fields does not update it. The generated route input/output types do follow the specs.

## Consequences
- `sysmara start` and generated apps answer the same requests identically by construction. Parity tests compare them.
- Most spec edits no longer require touching editable code, which keeps agent edits inside the zones ADR-006 allows.
- Projects scaffolded before 0.9.0 must be migrated once (AX505 points to the upgrading guide).
- The runtime helper surface grew, and it is now a compatibility contract. Changing it costs a minor bump (pre-1.0) and a migration note.

## Alternatives considered
- **Regenerate editable files on every build.** Destroys user code and violates ADR-006.
- **Generated apps call `registerCapabilityRoutes(specs)` and parse YAML at startup.** Simplest, but it removes the per-capability extension points and makes generated apps depend on spec files at runtime. Rejected: generated apps stay compiled artifacts.
- **Merge-based regeneration of editable files (marker regions).** Fragile and hard to verify. Rejected in favour of a hard data/behaviour split.
