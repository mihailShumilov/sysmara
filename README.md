# SysMARA

**Model / Architecture / Runtime Abstraction for AI-native backends**

> An AI-native backend framework where architecture is machine-readable, constraint-aware, and safe for AI-driven change.

## Build from One Prompt

Write a single product description. An AI agent reads [BOOTSTRAP.md](./BOOTSTRAP.md) and generates a fully working SysMARA project — specs, compiled routes, tests, running server.

```
Human: "Build a task manager with workspaces, tasks, and user roles"

AI Agent:
  → npx @sysmara/core init
  → Generates entities, capabilities, policies, invariants, modules, flows
  → sysmara build (validates + compiles)
  → Implements capability handlers
  → Server running on :3000
```

Three complete examples in [examples/ai-prompts/](./examples/ai-prompts/):
- **saas-task-manager** — workspaces, tasks, assignments, roles
- **ecommerce-api** — products, orders, inventory, checkout flow
- **blog-platform** — posts, authors, tags, moderation

See [docs/one-prompt-workflow.md](./docs/one-prompt-workflow.md) for the full step-by-step protocol with AI prompts.

## What is SysMARA?

Traditional backend frameworks assume that a human developer understands the hidden architecture of the system: which modules depend on which, what constraints apply to each field, how a change in one entity ripples through capabilities, policies, and invariants. This implicit knowledge lives in documentation, tribal memory, and convention. It works when humans are the primary implementors, but it breaks down the moment an AI agent is tasked with making changes.

SysMARA takes a different approach. Every architectural decision — entity definitions, capability contracts, policy rules, invariant constraints, module boundaries — is expressed as a machine-readable YAML spec. These specs form a **system graph**: a formal, queryable representation of the entire backend. AI agents read the graph, understand the constraints, and generate code that is provably consistent with the system's rules.

In a SysMARA project, humans define the boundaries — what entities exist, what operations are allowed, what invariants must hold. AI agents are the primary implementors, working within those boundaries to generate route handlers, service logic, and test scaffolds. The framework enforces safety through edit zones, boundary validation, and impact analysis, ensuring that no change — human or AI-driven — violates the system's formal truth.

## Core Concepts

### AI System Graph

The system graph is a directed graph where every entity, capability, policy, invariant, module, flow, route, and generated file is a node, and every relationship between them is a typed edge. It is built automatically from your YAML specs and written to `.framework/system-graph.json`. AI agents consume this graph to understand the full topology of your system before making any change.

**Node types:** `entity`, `capability`, `module`, `policy`, `invariant`, `flow`, `route`, `file`

**Edge types:** `belongs_to`, `uses_entity`, `governed_by`, `enforces`, `protects`, `depends_on`, `triggers`, `exposes`, `step_of`, `owns`

The `file` nodes represent generated artifacts (route handlers, test scaffolds, metadata) for each capability. The `owns` edge connects a module to the files generated for its capabilities, enabling impact analysis to show exactly which files are affected by a change.

The companion **system map** (`.framework/system-map.json`) is a higher-level index designed specifically for AI consumption: it lists modules with their capabilities, entities, and dependencies in a flat, scannable format.

### Capability Compiler

Capabilities are the unit of work in SysMARA. Each capability (e.g., `create_user`, `get_user`) is a named operation with defined inputs, outputs, policies, and invariants. The capability compiler reads these specs and generates:

- **Route handlers** with typed request/response signatures
- **Test scaffolds** with cases derived from the spec
- **Validation logic** based on field constraints

Generated code is written to the `app/generated/` directory. The **scaffold** step then generates starter implementation files in `app/` — entity interfaces in `app/entities/`, capability handlers in `app/capabilities/`, policy enforcers in `app/policies/`, invariant validators in `app/invariants/`, and service classes in `app/services/`. Scaffold files are written once and never overwritten, so developers (human or AI) can safely edit them.

### Change Protocol

Every change to a SysMARA system follows a formal model:

1. **Spec change** — The YAML specs are updated to reflect the desired state
2. **Validation** — Cross-reference validation ensures consistency (e.g., a capability references an entity that exists)
3. **Impact analysis** — The framework computes which parts of the system are affected
4. **Compilation** — The capability compiler regenerates affected artifacts
5. **Diagnostics** — The diagnostics engine verifies the system is healthy

This protocol ensures that changes are never made in isolation. Every modification is understood in the context of the full system.

## How SysMARA Differs

| Feature | Express/NestJS | SysMARA |
|---------|---------------|-------|
| Architecture | Implicit/convention | Machine-readable graph |
| Primary developer | Human | AI agent |
| Constraints | Documentation | Enforced invariants |
| Changes | File edits | Capability-level modeling |
| Dependencies | npm/import | Module boundary enforcement |
| Safety | Linting | Edit zone enforcement |
| Validation | Runtime checks | Spec-time cross-validation |
| Impact analysis | Manual review | Automated graph traversal |

## Quick Start

### Initialize a new project

```bash
npx @sysmara/core init --db postgresql --orm sysmara-orm
```

This creates the full project structure: YAML specs, database config, Docker environment (`docker-compose.yml`, `Dockerfile`), environment files (`.env.example`, `.env.local`), and `.gitignore`.

Options: `--db` (`postgresql`/`mysql`/`sqlite`; `pg` and `postgres` are accepted as aliases for `postgresql`), `--orm` (`sysmara-orm`/`prisma`/`drizzle`/`typeorm`), `--no-implement` (scaffold TODO stubs instead of working handlers: init writes the stubs for the starter specs into `app/` right away and the generated npm `build` scripts run `sysmara build --no-implement`). Unknown `--db` or `--orm` values are rejected with an error.

`sysmara.config.yaml` is validated on every command. A missing file means defaults are used; malformed YAML, an unknown `database.adapter` / `database.provider`, or a wrongly typed key (e.g. `port: "abc"`) stops the command with an error naming the file and the offending key.

### Build and start

```bash
docker compose up -d    # Start local database (PostgreSQL/MySQL only)
sysmara build           # Full build pipeline
sysmara start           # Start the server with auto-wired routes
```

That's it. `sysmara start` parses your YAML specs, runs the diagnostics, connects to the database, creates tables, auto-wires every capability to an HTTP route, and starts the server. No manual route registration, no entry point boilerplate.

`sysmara start` **refuses to serve specs with diagnostic errors**: it prints them and exits 1 before touching the database (warnings such as AX703 are printed and do not block). It also prints a warning that it trusts the client-supplied `X-Actor-Id` / `X-Actor-Roles` headers (see [Policy enforcement](#policy-enforcement)). It does not run invariants, which are application code; generated apps do.

> **Upgrading from 0.8?** Read [Upgrading from 0.8 to 0.9](docs/upgrading.md): routes, status codes, the generated app layout and some exports changed.

```
SysMARA Server
  Parsing specs...
  Connecting to database...
  ✓ Connected to postgresql (sysmara-orm)
  Applying database schema...
  ✓ Schema applied

  Registering routes...
  ✓ POST   /users                    → create_user
  ✓ GET    /users/:id                → get_user

  ✓ Server running at http://localhost:3000
```

### Alternative: Build generates a server entry point

`sysmara build` also generates `app/server.ts`, a standalone bootstrap (config, ORM, actor extractor, listen, shutdown) that calls `registerCapabilities(server, orm)` from the generated `app/generated/handlers-index.ts`. It lists no routes itself, so a capability added to the specs is served after the next `sysmara build`. You can customize it. The generated project compiles it with TypeScript and runs the compiled output, so it works on every supported Node version (>= 20.19) without a TypeScript loader:

| Script | Runs |
|---|---|
| `npm run build` | `sysmara build && tsc -p tsconfig.json` (emits `dist/app/server.js`; generated vitest scaffolds are excluded) |
| `npm start` | `NODE_ENV=production node dist/app/server.js` |
| `npm run dev` | `npm run build && node --watch dist/app/server.js` (plus `docker compose up -d` for PostgreSQL/MySQL) |
| `npm run watch` | `tsc -p tsconfig.json --watch`; run it next to `npm run dev` to recompile on save |
| `npm run typecheck` | `tsc -p tsconfig.json --noEmit` |

`typescript` and `@types/node` are devDependencies of the generated project, and the generated `Dockerfile` runs the same build and starts `dist/app/server.js`.

### Run diagnostics

```bash
sysmara doctor
```

Runs the diagnostics engine (32 AX diagnostic codes, AX101–AX704) and outputs a detailed report of errors, warnings, and suggestions. Its *Scaffold Stamps* section reports **AX505** (warning) for editable files scaffolded for an older layout: each scaffolded file carries a `// Scaffolded-By: @sysmara/core@<version>` line, and a file without one, or from before the 0.9.0 layout, should be re-scaffolded (see [the upgrade guide](docs/upgrading.md)). AX505 never makes doctor unhealthy.

### Generate the system graph

```bash
sysmara graph
```

Builds `system-graph.json` and `system-map.json` in the `.framework/` directory.

## Flow Execution Engine

SysMARA v0.4.0 includes a production-ready Flow Execution Engine that makes flows actually execute — not just validate. Flows are multi-step workflows triggered by capabilities, with full saga compensation, retry logic, and AI-readable execution logs.

### Core Features

- **Steps are capabilities** — each step maps to a declared CapabilitySpec; a step whose `action` is not a declared capability cannot run and is reported as an error by both `sysmara validate` (`UNRESOLVED_STEP_ACTION`) and the diagnostics engine (`AX207`)
- **Context threading** — output of step N is available as input to step N+1
- **Saga compensation** — on failure, compensation runs in reverse order for completed steps; a step whose `compensation` is not a declared capability could never be compensated and is reported as an error by both `sysmara validate` (`UNRESOLVED_COMPENSATION_REF`) and the diagnostics engine (`AX210`)
- **Retry with exponential backoff** — configurable max retries and base delay
- **Condition evaluation** — safe expression evaluation (no eval) for step conditions: `context.*` property paths, string/number/boolean/`null`/`undefined` literals, `===` `!==` `==` `!=` `<` `>` `<=` `>=`, `&&`/`and`, `||`/`or`, parentheses, prefix `!` (binds tighter than comparisons, as in JavaScript) and `not` (negates the whole comparison that follows). Malformed conditions (trailing tokens, unbalanced parentheses, unterminated strings) throw instead of being partially evaluated
- **AI-readable execution log** — every state transition recorded as structured JSON

### Usage

```typescript
import { FlowExecutor } from '@sysmara/core';

const executor = new FlowExecutor(specs, {
  capabilityHandler: async (capability, input, context) => {
    // Execute the capability — plug in your own DB/service logic
    return myService.run(capability, input);
  },
});

// Execute a flow
const result = await executor.execute('user_signup_flow', {
  email: 'alice@example.com',
  role: 'member',
});

console.log(result.status);           // "completed" | "failed" | "compensated"
console.log(result.summary);          // AI-readable summary
console.log(result.steps);            // Detailed step records

// Validate a flow before execution
const validation = executor.validate('user_signup_flow');

// Query execution history
const log = executor.getExecutionLog();
console.log(log.summarize());         // Success rate, avg duration, recent failures
```

### Flow Spec Example

```yaml
flows:
  - name: user_signup_flow
    description: Full user signup with compensation
    trigger: user_signup
    module: auth
    steps:
      - name: create_user
        action: create_user
        onFailure: compensate
        compensation: delete_user
      - name: create_profile
        action: create_profile
        onFailure: compensate
        compensation: delete_profile
      - name: send_email
        action: send_welcome_email
        onFailure: skip
      - name: admin_setup
        action: setup_admin
        onFailure: abort
        condition: 'context.input.role === "admin"'
```

## Database Layer

SysMARA ships a pluggable database adapter system with real database drivers. Configure in `sysmara.config.yaml`:

```yaml
database:
  adapter: sysmara-orm   # sysmara-orm | prisma | drizzle | typeorm
  provider: postgresql   # postgresql | mysql | sqlite
  connectionString: "postgresql://user:pass@localhost:5432/mydb"
```

### Supported Database Drivers

| Provider | Package | Install |
|----------|---------|---------|
| PostgreSQL | `pg` | `npm install pg` |
| MySQL | `mysql2` | `npm install mysql2` |
| SQLite | `better-sqlite3` | `npm install better-sqlite3` |

Drivers are optional peer dependencies — install only the one you need. The ORM uses an in-memory store only when no `connectionString` is configured (useful for tests). With a connection string, the configured provider's driver must be installed: if it is missing, `connect()` throws an error with the install command (for example `npm install better-sqlite3`). The SQLite driver creates the database file's parent directory if it does not exist, and `sysmara start` resolves a relative SQLite path (such as `file:./data/dev.db`) against the project root.

The in-memory store understands the SQL the ORM generates: `SELECT * | "col", ...` (only the listed columns are returned, missing ones as `null`), `WHERE "col" = $N [AND ...]`, `ORDER BY "col" [ASC|DESC]`, `LIMIT` and `OFFSET`, `INSERT`, and `UPDATE`/`DELETE` with or without a `WHERE` clause (without one, every row is affected). SQL it cannot interpret throws an error instead of returning wrong results. It also enforces the `FOREIGN KEY` constraints of the schema passed to `exec()` (e.g. by `applySchema()`) the way SQLite does: an insert or update must reference an existing row, and a referenced row cannot be deleted or have its key changed.

MySQL has no `RETURNING` clause, so the MySQL driver runs `INSERT`/`UPDATE` without it and reads the row back: after an insert by the provided `id` (or MySQL's `insertId`), after an update with the statement's own `WHERE` clause. `SysmaraRepository.create()` generates a missing `id` itself (`crypto.randomUUID()`) when the entity's `id` field is `string` or `uuid`, on every provider, so a create always returns the stored row with its id.

The SQLite driver runs `RETURNING` natively (SQLite 3.35+, bundled with `better-sqlite3` 11 and later) and reuses prepared statements across calls (an LRU cache of 256 statements per connection, cleared by `exec()` and `disconnect()`).

### Provider-specific schemas

`sysmara db generate`, `sysmara db migrate` and `sysmara build` generate schemas for `database.provider`. A `sqlite` project gets SQLite DDL (`TEXT`, no `UUID`/`TIMESTAMPTZ`), a `mysql` project gets MySQL DDL. The sysmara-orm, Prisma and Drizzle adapters all honour the provider; `DatabaseAdapter.generateSchema(specs, provider?)` and `generateMigration(prev, next, provider?)` default to `postgresql` when called without one.

- **sysmara-orm** migrations are executable: real `CREATE TABLE`, typed `ADD COLUMN` (with SQLite-safe defaults and unique indexes), and `DROP TABLE ... CASCADE` only on PostgreSQL.
- **Prisma** schemas include back-relation fields (`prisma validate` passes), make relations optional when the foreign key is, name self-relations and emit enums for enum-constrained fields.
- **Drizzle** schemas add `.references()` for `<entity>_id` fields, use `uuid` foreign-key columns on PostgreSQL and emit enums for enum-constrained fields.

### Supported Adapters

| Adapter | Type | Best for |
|---------|------|----------|
| `sysmara-orm` | Native | AI-agent workflows, zero-config CRUD |
| `prisma` | Third-party | Teams already using Prisma |
| `drizzle` | Third-party | Edge/serverless, TypeScript-first |
| `typeorm` | Third-party | NestJS/Java-style projects |

### CLI

```bash
sysmara db generate    # generate schema files from entity specs
sysmara db migrate     # write a migration (SQL + .plan.json) from an empty schema to the current specs
sysmara db status      # show the configured adapter/provider and the registered adapters
```

`db status` does not connect to the database or track applied migrations; it reports configuration only. `db migrate` always diffs an empty schema against the current specs (a full baseline migration), it does not diff against the previous migration.

## SysMARA ORM

SysMARA ORM is an AI-native ORM built from the ground up for agent workflows — not adapted from human tooling.

### Core principles

**Schema IS the System Graph.** The ORM has no separate schema file. It reads `system-graph.json` directly. There is one source of truth.

**Every query is a capability.** There are no arbitrary queries. Every database operation maps to a declared capability in your specs. AI agents cannot make unauthorized queries.

**Invariants are database constraints.** Invariants declared in `invariants.yaml` are enforced at the database level — not just in runtime validation. The ORM knows your constraints because it reads the spec.

**Machine-readable operation log.** Every query is logged as structured JSON:

```json
{
  "capability": "create_user",
  "entity": "user",
  "operation": "insert",
  "invariants_checked": ["email_must_be_unique"],
  "affected_fields": ["email", "role"],
  "duration_ms": 12,
  "affected_rows": 1,
  "sql_template": "INSERT INTO users (email, role) VALUES ($1, $2)"
}
```

AI agents can read this log to understand what the system is doing — not guess from opaque ORM internals. The in-memory log keeps the most recent 1000 entries (oldest dropped first); change the cap with `new SysmaraORM(dbConfig, specs, { operationLogMaxEntries: 5000 })`.

**Impact-aware migrations.** The migration engine diffs two versions of the specs into a plan that lists the affected capabilities and invariants and a risk level. `sysmara db migrate` writes that plan next to the SQL:

```
$ sysmara db migrate
════════════════════════════════════════════════════════════
  Database Migration
════════════════════════════════════════════════════════════
[INFO] Adapter:    sysmara-orm
[INFO] Output dir: app/database

────────────────────────────────────────
  Migration Files
────────────────────────────────────────
  - sysmara-orm/migrations/20261203093430_migration.sql
  - sysmara-orm/migrations/20261203093430_migration.plan.json
[OK] Generated 2 migration file(s).
```

The command does not prompt or apply anything. To inspect the impact of a change between two spec versions, use the API:

```typescript
import { MigrationEngine } from '@sysmara/core';

const engine = new MigrationEngine('postgresql');
const plan = engine.diff(previousSpecs, nextSpecs);
console.log(plan.riskLevel, plan.requiresReview);          // e.g. "medium", true
console.log(plan.affectedCapabilities, plan.affectedInvariants);
const sql = engine.generateSQL(plan);
```

### Usage

```typescript
import { SysmaraORM } from "@sysmara/core";

const orm = new SysmaraORM(dbConfig, specs);
await orm.connect();        // connects to the database
await orm.applySchema();    // creates tables (IF NOT EXISTS)

// Execute a declared capability
// Trusted path: no policies, input written as given (never pass a raw request body)
const user = await orm.capability("create_user", { email: "alice@example.com", role: "admin" });

// Typed repository
const repo = orm.repository("user");
const found = await repo.findOne({ email: "alice@example.com" });
const users = await repo.findMany({ role: "admin" });
await repo.update(found.id, { role: "member" });  // NotFoundError (404) if the id does not exist,
await repo.delete(found.id);                       // ValidationError (400) for an update with no fields

// Read operation log (most recent entries, capped at 1000 by default)
const log = orm.getOperationLog();

await orm.disconnect();     // close connection
```

## Project Structure

```
my-app/
  sysmara.config.yaml          # Project configuration
  system/                    # System specs (YAML)
    entities.yaml
    capabilities.yaml
    policies.yaml
    invariants.yaml
    modules.yaml
    flows.yaml
    safe-edit-zones.yaml
    glossary.yaml
  app/                       # Application code
    entities/                # Entity type definitions
    capabilities/            # Capability handlers (thin; read generated/wiring)
    policies/                # Policy hooks (the policy itself comes from the specs)
    invariants/              # Invariant validators
    services/                # Module services
    server.ts                # Bootstrap only; calls registerCapabilities()
    modules/ flows/ routes/ adapters/ protected/ tests/   # optional, yours
    generated/               # Framework-generated code, rewritten by every build
  .framework/                # Generated framework artifacts
    system-graph.json
    system-map.json
```

### Application Directory (`app/`)

| Directory | Purpose |
|-----------|---------|
| `entities/` | TypeScript type definitions for domain entities |
| `capabilities/` | One handler per capability. Scaffolded once, then yours; spec data comes from the generated wiring |
| `policies/` | `<camel>Policy = policySpec('<name>')` plus an editable `enforce<Name>()` hook for application code |
| `invariants/` | `validate<Name>(record)` per invariant; registered by name in `generated/invariants-index.ts` |
| `services/` | Module service classes (trusted programmatic paths) |
| `server.ts` | Bootstrap only: config, ORM, actor extractor, `registerCapabilities(server, orm)` |
| `modules/`, `flows/`, `routes/`, `adapters/`, `protected/`, `tests/` | Optional directories for your own code |
| `generated/` | Rewritten by every `sysmara build`; never edit (see below) |

Spec data lives only in the generated zone, so editing the YAML changes a generated app on the next `sysmara build` without touching editable files:

```
app/generated/
  wiring/capabilities/<name>.ts   wiring: CapabilityWiring (operation, route, idParam, entity, linkEntity,
                                  policies, requiredInputs, createDefaults, plans, outputFields,
                                  transition, invariants)
  wiring/policies.ts              every declared policy + policySpec(name) (deny-all once removed)
  wiring/index.ts                 capabilities by name + the route table
  handlers-index.ts               capability → handler module; registerCapabilities(server, orm)
  invariants-index.ts             invariant validators by name; checkInvariants(names, record)
  routes/<name>.ts                Input/Output types
  metadata/<name>.json            capability metadata
  tests/<name>.test.ts            test scaffolds
```

Scaffolded editable files carry a `// Scaffolded-By: @sysmara/core@<version>` stamp; `sysmara doctor` flags files from an older layout (AX505). The only thing a handler takes from its scaffold is the shape its **operation** implies, so changing a capability's operation means re-scaffolding its handler.

### System Specs (`system/`)

| File | Purpose |
|------|---------|
| `entities.yaml` | Entity definitions with typed fields and constraints |
| `capabilities.yaml` | Capability contracts (inputs, outputs, policies, invariants) |
| `policies.yaml` | Access control policies with conditions and effects |
| `invariants.yaml` | Data integrity constraints (uniqueness, format, range) |
| `modules.yaml` | Module boundaries, exports, and dependencies |
| `flows.yaml` | Multi-step business workflows |
| `safe-edit-zones.yaml` | File ownership and protected region declarations |
| `glossary.yaml` | Domain term definitions for AI context |

### Framework Output (`.framework/`)

| File | Purpose |
|------|---------|
| `system-graph.json` | Full system graph with nodes and typed edges |
| `system-map.json` | AI-facing index of modules, capabilities, and entities |
| `generated-manifest.json` | Every generated file with its source, edit zone and SHA-256 checksum |
| `diagnostics.json` | The diagnostics report of the last build |

### Reproducible builds

`sysmara build` output depends only on the specs, so the same specs always give the same files:

- **Timestamps**: `generatedAt` in `system-graph.json`, `system-map.json` and `generated-manifest.json`, and `timestamp` in `diagnostics.json`, are the only time-dependent values. They come from the wall clock unless [`SOURCE_DATE_EPOCH`](https://reproducible-builds.org/specs/source-date-epoch/) is set (whole seconds since 1970-01-01 UTC). A malformed value is an error. Generated source files (routes, tests, metadata, scaffolds, `server.ts`, database schemas) carry no timestamp, so their checksums only change when their content does.
- **Ordering**: everything is sorted by Unicode code point (`compareCodePoints`), never by `localeCompare`, so `LANG`, `LC_ALL` and the ICU build do not affect the output.

```bash
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct) sysmara build   # byte-identical on every machine
```

## Spec Format

### Entity

```yaml
entities:
  - name: user
    description: A registered user in the system
    module: users
    fields:
      - name: id
        type: string
        required: true
      - name: email
        type: string
        required: true
        constraints:
          - type: pattern
            value: "^[^@\\s]+@[^@\\s]+$"
            message: Must be an email address
          - type: unique
            value: email
      - name: role
        type: string
        required: true
        constraints:
          - type: enum
            value: [admin, member, guest]
```

Constraint `type` is one of `min`, `max`, `minLength`, `maxLength`, `pattern`, `enum`, `unique`; `value` is a number, a string or a list of strings; `message` is optional.

### Capability

```yaml
capabilities:
  - name: create_user
    description: Creates a new user account
    module: users
    entities: [user]
    input:
      - name: email
        type: string
        required: true
      - name: role
        type: string
        required: false
    output:
      - name: user
        type: reference
        required: true
    policies:
      - user_creation_policy
    invariants:
      - email_must_be_unique
    sideEffects:             # optional
      - Sends a welcome email
    idempotent: false        # optional
```

`name`, `description`, `module`, `entities`, `input`, `output`, `policies` and `invariants` are required (use `[]` for an empty list); `sideEffects`, `idempotent`, `operation`, `route` and `transition` are optional.

### Routes and operations

Every capability resolves to an **operation**, an **HTTP route** and, for state changes, a **transition**. One module computes all three: `resolveCapability()` in `src/model/capability-semantics.ts`. `sysmara start`, the generated `app/server.ts`, implement-mode scaffolding and `SysmaraORM.capability()` all use it, so they always agree.

By default they are inferred from the capability name. Prefixes are matched with their trailing underscore (`add_` matches `add_member`, not `addendum_post`), and `<plural>` is the first entity name plus `s`:

| Name prefix | Operation | Route |
|---|---|---|
| `create_`, `add_`, `register_` | `create` | `POST /<plural>` |
| `list_`, `get_all_`, `search_` | `list` | `GET /<plural>` |
| `get_`, `find_`, `fetch_` | `read` | `GET /<plural>/:id` |
| `update_`, `edit_`, `modify_` | `update` | `PUT /<plural>/:id` |
| `delete_`, `remove_`, `deactivate_` | `delete` | `DELETE /<plural>/:id` |
| `publish_`, `archive_`, `approve_`, `reject_`, `submit_`, `moderate_`, `flag_`, `unflag_`, `suspend_`, `activate_`, `close_`, `reopen_`, `cancel_`, `verify_`, `complete_`, `assign_`, `block_`, `unblock_`, `ban_`, `unban_`, `lock_`, `unlock_`, `pin_`, `unpin_`, `feature_`, `unfeature_`, `hide_`, `unhide_` | `transition` (sets `status`, e.g. `publish_` → `published`, `submit_*_for_review` → `in_review`) | `PATCH /<plural>/:id/<verb>` |
| `tag_`, `link_`, `invite_` | `associate` (creates a record in the link entity) | `POST /<owner plural>/:id/<verb>` |
| `untag_`, `unlink_`, `kick_` | `dissociate` (deletes the link record named by the body `id`) | `POST /<owner plural>/:id/<verb>` |
| anything else | `custom` (not served generically: 501 until implemented) | `POST /<name-with-dashes>` |

**Custom capabilities.** A capability that matches no verb rule is `custom`. `sysmara start` answers it with `501 NOT_IMPLEMENTED`, and the scaffold writes a handler stub that throws `NotImplementedError` for you to implement. Warning **AX703** lists custom capabilities that declare no `operation`: declare the operation if it is one of the generic ones (`operation: transition` plus `transition: { field: status, to: escalated }`, say) so it is served generically, or `operation: custom` once you implement it by hand.

Association capabilities route under their **owning** entity, not under a join entity: the owner is the entity named after the verb (`tag_post` → `post`), otherwise the entity the others refer to (by name, `post_tag` → `post`, or by a `<entity>_id` field). Rows are created in or deleted from the **link** entity: a join entity such as `post_tag`, otherwise one that refers to the owner. `tag_post` with `entities: [post_tag, post, tag]` is `POST /posts/:id/tag`; the `:id` post is loaded for policies, and the body `id` of a dissociate names the `post_tag` row to delete. `resolveAssociation()` (from `@sysmara/core/model`) returns `{ owner, link }`.

A status transition sets only its field (`status` by default). Other body fields are ignored; use an update capability to edit them.

**Creates and updates write only declared inputs.** A create or update writes only the body fields that are declared in the capability's `input` list **and** are columns of the entity (an update never writes `id`). Entity columns the capability does not declare are silently dropped, so a client cannot set, say, the `author_id` an `is_owner` policy reads by adding it to an update body. Body keys that are neither entity columns nor declared inputs are rejected with 400 `VALIDATION_ERROR` (`details: { entity, fields }`), and an update with nothing writable is a 400. Declare every field a client may set as an input, including a client-chosen `id` on create (otherwise one is generated). Values are type-checked against the column before writing (strings, UUIDs, integers, numbers, booleans including `1`/`0`, dates, json); a mismatch is a 400 with `details.field`. `sysmara start` and generated handlers share this through `pickWritableInput()` from `@sysmara/core` (the plan comes from `capabilityWritePlan()` in `@sysmara/core/runtime`).

**Responses and lists follow the declared fields.** A response contains only the capability's declared `output` fields that are entity columns (an output that names no column, such as an entity-typed or list wrapper output, returns whole records). List routes accept `?<input>=value` filters only for declared inputs, `order_by` only for exposed fields, `order_dir` `asc`/`desc`, and `limit` up to 1000 (default 50); anything else is a 400. Booleans round-trip as `true`/`false` on every database.

**Associates follow the same rule on the link entity.** An associate (`tag_post` → a `post_tag` row) writes only declared inputs that are columns of the link entity; other link columns are dropped and keys that are neither are a 400 (`details: { entity, fields }`). The owner foreign key (`<owner>_id`, e.g. `post_id`) is always set from the route `:id`, the record the policies were checked against, and never from the body, so a client cannot attach a row to a record it was not authorized for. Shared through `pickAssociationInput()` (the plan comes from `associationWritePlan()` in `@sysmara/core/runtime`). A dissociate removes only a link row whose `<owner>_id` is the route `:id`; another owner's row is a 404.

`SysmaraORM.capability()` and the generated `services/<module>.ts` classes are **trusted programmatic paths**: they enforce no policies and write the input they are given as-is. Call them from your own code with data you have already validated, never with a raw request body.

A create rejects a request that omits a required capability input with 400 `VALIDATION_ERROR` (`Missing required field: <name>`), after policies are checked and before anything is written. Other required **entity** fields the request omits (including optional inputs) get a default from the spec: the first `enum` value, a value listed in the field description, or a default based on the field name or type. A required input is never defaulted. `sysmara start` and generated create handlers share this check through `validateRequiredInputs()` from `@sysmara/core`.

When the name does not say what the capability does, declare it. Explicit fields always override inference:

```yaml
capabilities:
  - name: add_workspace_member
    description: Adds a user to a workspace
    module: workspaces
    entities: [workspace, user]
    input:
      - { name: user_id, type: string, required: true }
    output: []
    policies: []
    invariants: []
    operation: custom            # create | read | list | update | delete | transition | associate | dissociate | custom
    route:
      method: POST
      path: /workspaces/:id/members
  - name: promote_user
    description: Moves a user to the gold tier
    module: users
    entities: [user]
    input: []
    output: []
    policies: []
    invariants: []
    transition:                  # implies operation: transition → PATCH /users/:id/promote
      field: tier
      to: gold
```

An explicit route names its record parameter `:id`, `:<entity>_id`, or uses a single parameter; **AX704** (warning) flags a record operation whose route has several parameters and none of these.

`sysmara explain capability <name>` shows the resolved operation, route and transition, and for each whether it was inferred or declared (`--json`: `semanticsOrigin: { operation, route, transition }`, each `'spec'` or `'inferred'`). The same resolved semantics are on each capability node of `.framework/system-graph.json`. Diagnostic **AX701** (error) reports two capabilities that resolve to the same method and path (path parameter names are ignored), or a capability that shadows a built-in route (`GET /health`, `GET /_sysmara/routes`). Fix it by declaring a `route`. Cross-validation also reports a `transition.field` that is not a field of the primary entity, a `transition` on a non-`transition` operation, and `operation: transition` with no target that can be determined.

### Policy

```yaml
policies:
  - name: user_creation_policy
    description: Only admins can create users
    actor: admin
    capabilities:
      - create_user
    conditions:
      - field: actor.role
        operator: in
        value: [admin]
    effect: allow
```

#### Policy enforcement

`sysmara start` and implement-mode generated handlers enforce policies with the same runtime function, `enforcePolicies()` from `@sysmara/core`. The same specs therefore authorize the same way however the server is launched:

- A `deny` policy whose conditions all match forbids the request.
- If the capability lists `allow` policies, at least one of them must match.
- A capability without policies is open.
- An undefined policy fails closed (deny-all). A condition with an unknown operator is not evaluable: it never makes an `allow` policy match, and a `deny` policy fires unless another of its conditions is definitely false.

A violation returns HTTP 403 with code `FORBIDDEN` and the message `Policy violation: <policy>`.

> **The actor comes from client-supplied headers.** `sysmara start` and the generated `app/server.ts` build the actor from `X-Actor-Id` and `X-Actor-Roles` (`headerActorExtractor`). Any client can send any value, so policies are only as trustworthy as the network in front of the server. Use `sysmara start` for development or behind a trusted network. In production, put an authenticating proxy in front that sets (and strips client-sent) actor headers, or run the generated server with your own `actorExtractor` passed to `SysmaraServer`, which derives the actor from a verified token or session.

The policy's `actor` field is a required, descriptive label (who the policy is about, e.g. `admin` or `authenticated_user`). It is not evaluated: only `conditions` and `effect` decide access, so put role and identity checks in conditions such as `actor.roles has_role admin`.

Condition fields resolve as follows:

- `actor.*`, `caller.*` and `user.*` resolve against the actor. `id` is the actor id, `role` and `roles` are the role list from `X-Actor-Roles`, and any other key is read from `attributes`.
- `input.*`, `params.*`, `query.*` and `request.*` resolve against the request.
- `action` is the capability name.

String values with one of those prefixes are references, for example `value: actor.id`. `has_role` matches any of the listed roles, and `exists` with `"false"` requires the field to be absent.

`resource.*` resolves against the record the capability targets. `read`, `update`, `delete`, `transition`, `associate` and `dissociate` capabilities load that record **before** policies run (custom capabilities load nothing: their hand-written handler decides): the row of the first entity (for associations, the owning entity) whose id is the `:id` route parameter, or a body `id` (not for associations). `is_owner` compares `actor.id` with `value: resource.<owner_field>` (a bare `<owner_field>` means the same). The order is policies (403), then missing id (400), then missing record (404), so callers without permission cannot probe which ids exist. Only that row is loaded: `create` and `list` have no record, and relation paths such as `resource.workspace.owner_id` are never loaded.

**Absent values.** When a condition's field, or a reference in its value, resolves to nothing (`undefined` or `null`), the condition is **false for every operator except `exists: false`**. This includes `neq` and `not_in`. So an `allow` condition on absent data never grants access, and a `deny` condition on absent data never fires. A deny cannot lock everyone out, `super_admin` included, just because the data it inspects was not loaded. An empty string or an empty role list is present, not absent.

**AX702** (warning) reports `resource.*` paths that can never see data:
- on `create` or `list` capabilities, which load no record;
- on record capabilities whose route has no `:id` parameter and whose input has no `id` field;
- relation paths, meaning more than one segment after `resource.`.

It checks condition fields, reference values and bare `is_owner` field names. To fix it, read `input.*`, `query.*` or `actor.*` instead, give the capability a `/<plural>/:id/...` route, or store the value on the target entity itself.

### Invariant

```yaml
invariants:
  - name: email_must_be_unique
    description: Email addresses must be unique
    entity: user
    rule: No two users may share the same email address
    severity: error          # error | warning
    enforcement: runtime     # runtime | compile | both
```

Generated apps check `runtime` and `both` invariants of the record a capability writes **before** the write: create, update, transition and associate handlers call `checkInvariants(wiring.invariants, candidate)` on the row as it would be stored. An `error` violation is `422 INVARIANT_VIOLATION` (`details.invariant`) and nothing is written; `warning` violations are returned and do not block. Validators live in `app/invariants/<name>.ts` and are registered by name in `app/generated/invariants-index.ts`, so an invariant added to a capability in the YAML is enforced after the next `sysmara build`. `sysmara start` does not run invariants.

## v0.9.0 Status

### Production-Ready

- Spec parsing and validation with Zod 4 schemas
- Cross-reference validation engine
- System graph generation (nodes + typed edges)
- System map generation (AI-facing module index)
- Diagnostics engine with 32 AX codes (AX101–AX704)
- Capability compiler with route handler and test scaffold generation
- **Scaffold generator** — starter entity/capability/policy/invariant/service files from specs (with proper status-transition and association logic)
- Module boundary enforcement
- Invariant resolution engine
- Safe edit zone validation
- HTTP runtime with typed handlers and **header-based actor extraction** (`X-Actor-Id`, `X-Actor-Roles`). These headers are client-supplied: use `sysmara start` for development or trusted networks, and in production put authentication in front or pass your own `actorExtractor` (see [Policy enforcement](#policy-enforcement))
- Change Plan Protocol with risk classification and impact analysis
- CLI commands: init, add, validate, build, graph, compile, scaffold, start, doctor, explain, impact, plan, check boundaries, db, flow
- **`sysmara start`** — auto-wires all capabilities to HTTP routes, connects to DB, applies schema, starts server, and **enforces capability policies** (403 on violation), with the same semantics as generated handlers
- **Mass-assignment guard** — creates and updates write only the capability's declared inputs; unknown body keys, query filters and `order_by` columns are a 400
- **Single source of capability semantics** — `resolveCapability()` drives the routes and operations of `sysmara start`, the generated server, the scaffolding and the ORM. Optional explicit `operation`, `route` and `transition` spec fields override name inference, AX701 catches route collisions, AX702 catches policy conditions that can never be evaluated, AX703 lists custom capabilities without an `operation`, and AX704 flags routes that do not name their record
- **Generated wiring** — implement-mode apps read every spec-derived value from `app/generated/wiring/`, rewritten by each `sysmara build`, so YAML edits (policies, inputs, outputs, new capabilities, invariants) take effect without touching editable files; AX505 flags editable files from an older layout
- **Invariants before writes** — generated handlers check runtime invariants on the candidate row before writing (422 `INVARIANT_VIOLATION`)
- **Real database drivers** — PostgreSQL (`pg`), MySQL (`mysql2`), SQLite (`better-sqlite3`), in-memory fallback
- **Server entry point generation** — `sysmara build` generates a bootstrap-only `app/server.ts` that registers every capability through the generated `registerCapabilities()`
- **Proper error mapping** — policy violations return 403, not found returns 404 (including scaffolded read and status-transition handlers), validation returns 400, oversized request bodies return 413 (in both `sysmara start` and generated handlers)
- **Pagination** — list handlers support `?limit=N&offset=N&order_by=field&order_dir=asc|desc` (default limit 50, at most 1000); `order_dir` is case-insensitive, and an invalid direction, a non-integer/negative `limit`/`offset` or a `limit` above 1000 returns 400
- **Request limits** — request bodies are capped at 1 MiB by default (`maxBodySize` server option)
- **Validated configuration** — `sysmara.config.yaml`, including the `database` section, is checked against a schema
- **tsconfig.json generation** — `sysmara init` generates a TypeScript config out of the box
- **Current core dependency** — `sysmara init` writes `"@sysmara/core": "^<installed version>"` into the generated `package.json`, so new projects install the same release that created them
- Database adapter interface and registry
- Prisma adapter (schema + repository generation)
- Drizzle adapter (TypeScript-first schema)
- TypeORM adapter (@Entity classes)
- SysMARA ORM (AI-first ORM with real DB execution, capability-based queries, operation log, migration engine)
- Flow Execution Engine (saga compensation, retry with backoff, condition evaluation, AI-readable execution log)

### Experimental

- Impact analysis (graph traversal for change surface computation)
- Generated artifact management

### Planned for Later

- Full codegen pipeline (API clients)
- Multi-agent coordination (lock-free concurrent spec editing)
- Plugin system (custom diagnostics, compilers, and validators)
- API client generation (TypeScript, Python, Go)

## Installation

```bash
npm install @sysmara/core
```

Requires Node.js 20.19 or later.

The runtime dependencies are `yaml` and [zod](https://zod.dev) 4. The spec, config and change-plan schemas exported from `@sysmara/core` (`entitySpecSchema`, `changePlanSchema`, ...) and `@sysmara/core/spec` (also `sysmaraConfigSchema`) are zod 4 schemas, so compose them with zod 4 rather than zod 3. Their default error messages are zod 4's; pass the exported `specErrorMap` (`schema.safeParse(value, { error: specErrorMap })`) to get the same wording `sysmara validate` prints (`Required`, `Expected string, received number`, ...).

## CLI

```bash
# Initialize a new project with example specs, tsconfig.json, Docker, env files
sysmara init
sysmara init --db postgresql --orm sysmara-orm   # --db: postgresql|mysql|sqlite (pg, postgres = postgresql)
sysmara init --db sqlite --no-implement          # scaffold TODO stubs instead of working handlers

# Add a spec (entity, capability, policy, invariant, module, flow)
sysmara add <type> <name>

# Parse and cross-validate all specs
sysmara validate

# Parse, validate, build graph, compile, scaffold, and diagnose
sysmara build
sysmara build --no-implement   # scaffold TODO stubs instead of working handlers

# Build system-graph.json and system-map.json
sysmara graph

# Run the capability compiler
sysmara compile

# Comprehensive system health check
sysmara doctor

# Check module boundary violations
sysmara check boundaries

# Explain a capability, invariant, or module
sysmara explain <type> <name>

# Analyze impact of a capability or entity
sysmara impact <type> <name>

# Create and display change plans
sysmara plan create <title>
sysmara plan show <file>

# Database commands
sysmara db generate    # generate schema files from entity specs
sysmara db migrate     # write a baseline migration (SQL + impact plan) for the current specs
sysmara db status      # show the configured adapter/provider and registered adapters

# Generate starter app/ files from specs (skip existing). Always writes TODO stubs;
# `sysmara build` scaffolds working handlers unless --no-implement is given
sysmara scaffold

# Start the server with auto-wired routes
sysmara start
sysmara start --port 8080 --host 127.0.0.1
sysmara start --no-schema   # skip DB schema creation

# Flow execution
sysmara flow list                        # list all flows with step counts
sysmara flow validate <name>             # validate a flow
sysmara flow run <name> --input <json>   # execute a flow
sysmara flow log                         # show execution log summary

# Show help / version
sysmara help                 # also: --help / -h after any command (the command is not run)
sysmara --version            # also: -v
```

Most commands accept `--json` for machine-readable output. A flag a command does not accept is reported as a warning on stderr and ignored.

## API

```typescript
import {
  parseSpecDirectory,
  crossValidate,
  buildSystemGraph,
  buildSystemMap,
  compileCapabilities,
  runDiagnostics,
  formatDiagnosticsTerminal,
  validateEditZones,
  analyzeImpact,
  resolveConfig,
  // Change Plan Protocol
  generateChangePlan,
  createEmptyPlan,
  renderChangePlanTerminal,
  // Flow Execution Engine
  FlowExecutor,
  FlowExecutionLog,
  evaluateCondition,
  // Scaffold
  scaffoldSpecs,
  // Database
  SysmaraORM,
  SysmaraRepository,
  MigrationEngine,
  registerAdapter,
  getAdapter,
  listAdapters,
} from '@sysmara/core';

// Load and parse specs
const config = resolveConfig();                       // reads ./sysmara.config.yaml
const { specs, diagnostics } = await parseSpecDirectory(config.specDir);
if (!specs) throw new Error(diagnostics.map((d) => d.message).join('\n'));

// Validate cross-references (returns Diagnostic[])
const errors = crossValidate(specs);

// Build the system graph
const graph = buildSystemGraph(specs);
const map = buildSystemMap(specs);

// Compile capabilities
const output = compileCapabilities(specs);

// Scaffold starter implementation files (ScaffoldOptions: { implement?: boolean })
const stubs = scaffoldSpecs(specs);                       // TODO stubs (default, like `sysmara scaffold`)
const scaffold = scaffoldSpecs(specs, { implement: true }); // working ORM handlers (like `sysmara build`)
// scaffold.files → entities/*.ts, capabilities/*.ts, policies/*.ts, etc. (paths relative to app/)

// Run diagnostics
const report = runDiagnostics(specs);
console.log(formatDiagnosticsTerminal(report));

// With a generated manifest, safe-edit-zone globs (`app/generated/**`) are
// matched against manifest paths resolved under generatedDir (default 'app/generated')
const withSafety = runDiagnostics(specs, output.manifest, { generatedDir: 'app/generated' });

// The same glob matching applies to validateEditZones: protected globs flag
// editable generated files, and every manifest file must be covered by a zone
const zoneViolations = validateEditZones(specs.safeEditZones, output.manifest, { generatedDir: 'app/generated' });

// Analyze impact (null when the target node does not exist)
const impact = analyzeImpact(graph, 'entity:user');

// Database — SysMARA ORM
const orm = new SysmaraORM(dbConfig, specs);
await orm.connect();
await orm.applySchema();
const repo = orm.repository('user');
const user = await repo.findOne({ email: 'alice@example.com' });
await orm.disconnect();
```

### Runtime Server

```typescript
import { SysmaraServer, NotFoundError } from '@sysmara/core';

const server = new SysmaraServer({
  port: 3000,
  maxBodySize: 512 * 1024, // bytes; default 1 MiB, larger bodies get HTTP 413
  // Derive the actor from verified credentials in production (the default actor is anonymous;
  // headerActorExtractor trusts the client-supplied X-Actor-Id / X-Actor-Roles headers)
  actorExtractor: async (req) => verifySession(req.headers.authorization),
});

server.get('/users/:id', 'get_user', async (ctx) => {
  const user = await findUser(ctx.params.id);
  if (!user) throw new NotFoundError('user not found'); // → HTTP 404
  return user;
});

await server.start();
```

Throw `NotFoundError` (404), `ValidationError` / `BadRequestError` (400), `ForbiddenError` (403), `ConflictError` (409), `PayloadTooLargeError` (413), `InvariantViolationError` (422) or `NotImplementedError` (501) from handlers; any other `SysmaraError` uses its own status code, and unknown errors become 500. Every `SysmaraError` accepts `{ cause }`; the server logs the stack and cause of unexpected errors and sends the client only `INTERNAL_ERROR`.

`start()` installs SIGINT/SIGTERM handlers for graceful shutdown; `stop()` removes them, so servers can be started and stopped repeatedly (e.g. in tests) without leaking process listeners.

### Stable API and subpaths

The package root, `@sysmara/core`, is the stable API: everything generated code imports, plus the functions documented above. `tests/integration/public-api.test.ts` pins the exact list. It covers:

- **Specs and pipeline**: `parseSpecDirectory`, `crossValidate`, the zod schemas and `specErrorMap`, `buildSystemGraph`, `buildSystemMap`, `compileCapabilities`, `compileWiring`, `scaffoldSpecs`, `runDiagnostics` and its formatters, `analyzeImpact`, the change-plan functions, `resolveConfig` / `loadConfig`, the safety, invariant and boundary validators.
- **Capability semantics**: `resolveCapability`, `CAPABILITY_OPERATIONS`.
- **Runtime**: `SysmaraServer`, `Router`, `Logger`, the error classes, `headerActorExtractor`, the policy runtime (`enforcePolicies`, `policyPermits`, `policyContextFor`, `authorizeRecord`, `authorizeOptionalRecord`, `undeclaredPolicy`), the wiring (`buildWiring`, `capabilityWiring`, `createWiredHandler`, `registerWiredHandlers`, `transitionUpdate`), and the request helpers handlers call (`pickWritableInput`, `pickAssociationInput`, `resolveDissociationId`, `validateRequiredInputs`, `parseListQuery`, `projectOutput`, `checkInvariants`).
- **Database and flows**: `SysmaraORM`, `SysmaraRepository`, `MigrationEngine`, the adapters and adapter registry, `createDriver`, `FlowExecutor`, `FlowExecutionLog`.

Lower-level building blocks are exported from subpaths only:

| Subpath | Contents |
|---|---|
| `@sysmara/core/runtime` | The whole runtime, including the planners and request helpers behind the root API (`capabilityWritePlan`, `associationWritePlan`, `policyConditionsMatch`, `targetRecordId`, `registerCapabilityRoutes`, `createCapabilityHandler`, `DEFAULT_MAX_LIMIT`, …) |
| `@sysmara/core/model` | Capability semantics and planners: `VERB_RULES`, `matchVerbRule`, `pluralizeResource`, `resourceBasePath`, `routeKey`, `resolveAssociation`, `resolveIdParam`, `sqlOperationOf`, … |
| `@sysmara/core/spec` | Parsers, cross-validation and every schema (`sysmaraConfigSchema`, `databaseConfigSchema`, …) |
| `@sysmara/core/graph`, `/compiler`, `/diagnostics` | The graph builders, the compilers (`WIRING_DIR`, `HANDLERS_INDEX_PATH`, `INVARIANTS_INDEX_PATH`, …) and the diagnostic checks (`checkScaffoldStamps`, …) |

## License

MIT
