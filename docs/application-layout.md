# SysMARA Application Layout

This document defines the canonical directory structure for applications built with SysMARA.

## Directory Structure

```
/app                        Application code
  /entities                 Entity implementations
  /capabilities             Capability handler implementations
  /policies                 Policy specs and enforcers (evaluated by the @sysmara/core runtime)
  /invariants               Invariant validation logic
  /modules                  Module-level composition
  /flows                    Flow orchestration
  /routes                   Route definitions and middleware
  /services                 Shared application services
  /adapters                 External system adapters (DB, APIs, etc.)
  /generated                Compiler-generated code, rewritten by every build (DO NOT EDIT):
                            wiring/, handlers-index.ts, invariants-index.ts, routes/, metadata/, tests/
  server.ts                 Bootstrap (editable): calls the generated registerCapabilities()
  /protected                Infrastructure code (REQUIRES AUTHORIZATION)
  /tests                    Application tests

/system                     Machine-readable specifications (YAML)
  architecture.yaml         System-level architecture metadata
  entities.yaml             Entity definitions
  capabilities.yaml         Capability definitions
  policies.yaml             Policy definitions
  invariants.yaml           Invariant definitions
  modules.yaml              Module and boundary definitions
  flows.yaml                Flow definitions
  safe-edit-zones.yaml      File ownership and edit permissions
  glossary.yaml             Domain glossary

/.framework                 Framework-generated artifacts (DO NOT EDIT)
  system-map.json           AI-facing system index
  system-graph.json         Full system graph
  diagnostics.json          Latest diagnostics report
  generated-manifest.json   Manifest of all generated files

sysmara.config.yaml           Framework configuration
```

## Folder Details

### `/app/entities`
- **Purpose:** TypeScript implementations of domain entities
- **AI editable:** Yes
- **Generated:** No (but scaffolds may be generated into /generated)
- **Owner:** Module owner

### `/app/capabilities`
- **Purpose:** Handler implementations for each capability (`handle<PascalName>(ctx)` plus `setOrm(orm)`)
- **AI editable:** Yes
- **Generated:** Scaffolded once by `sysmara build` and never overwritten. The operation comes from the capability (see *Routes and operations* in BOOTSTRAP.md). Handlers that target an existing record start with `authorizeRecord(...)`: it loads the record and enforces the capability's policies with it as `resource`. Create and list handlers start with `enforcePolicies(...)`. Keep these calls first when editing
- **Owner:** Module owner

### `/app/policies`
- **Purpose:** One module per policy, exporting the policy spec (`<name>Policy: PolicySpec`) and `enforce<Name>(actor, context?)`. Evaluation is delegated to `policyPermits` / `enforcePolicies` from `@sysmara/core`, the same runtime `sysmara start` uses. Semantics: deny wins, allows are OR-ed, fail-closed (see BOOTSTRAP.md Step 5)
- **AI editable:** Yes, but change access rules in `system/policies.yaml` and keep the exported spec in sync
- **Generated:** Scaffolded once by `sysmara build`
- **Owner:** Module owner

### `/app/invariants`
- **Purpose:** Runtime invariant validation functions
- **AI editable:** Yes, but must match spec definitions
- **Generated:** No
- **Owner:** Module owner

### `/app/modules`
- **Purpose:** Module composition and wiring
- **AI editable:** Yes
- **Generated:** No
- **Owner:** Module owner

### `/app/flows`
- **Purpose:** Multi-step flow orchestration
- **AI editable:** Yes
- **Generated:** No
- **Owner:** Module owner

### `/app/routes`
- **Purpose:** Custom HTTP routes and middleware. Capability routes are not declared here: they come from `resolveCapability()` (name inference or the capability's explicit `route`) and are registered by `app/server.ts` or `sysmara start`
- **AI editable:** Yes
- **Generated:** Typed route stubs are generated into `/app/generated/routes`
- **Owner:** Module owner

### `/app/services`
- **Purpose:** Shared application services (logging, config, etc.)
- **AI editable:** Yes
- **Generated:** No
- **Owner:** Platform team

### `/app/adapters`
- **Purpose:** External system adapters (databases, third-party APIs)
- **AI editable:** Yes
- **Generated:** No
- **Owner:** Platform team

### `/app/generated`
- **Purpose:** All compiler-generated code
- **AI editable:** NO — will be overwritten on recompile
- **Generated:** Yes
- **Owner:** SysMARA Capability Compiler

### `/app/protected`
- **Purpose:** Infrastructure and security-critical code
- **AI editable:** NO — requires explicit authorization
- **Generated:** No
- **Owner:** Platform/security team

### `/app/tests`
- **Purpose:** Application test files
- **AI editable:** Yes (test scaffolds are generated as editable)
- **Generated:** Scaffolds only
- **Owner:** Module owner

### `/system`
- **Purpose:** YAML specifications — the source of system truth
- **AI editable:** Yes, with validation
- **Generated:** No
- **Owner:** System architect / AI agent (with review)

### `/.framework`
- **Purpose:** Framework output artifacts
- **AI editable:** NO — regenerated by framework commands
- **Generated:** Yes
- **Owner:** SysMARA framework
