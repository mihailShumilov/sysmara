# SysMARA Bootstrap Protocol — For AI Agents

> You are an AI agent. A human has given you a product description. Your job is to turn it into a fully working SysMARA backend project. Follow this protocol exactly.

## Prerequisites

```bash
node --version  # Must be >= 20.0.0
npm install -g @sysmara/core
```

## Protocol: From Product Description to Running Server

### Step 1: Initialize the Project

```bash
mkdir my-project && cd my-project
npx @sysmara/core init --db postgresql --orm sysmara-orm
```

Available options:
- `--db`: `postgresql` (default), `mysql`, `sqlite`
- `--orm`: `sysmara-orm` (default), `prisma`, `drizzle`, `typeorm`

This creates:
- `sysmara.config.yaml` — project configuration with database settings
- `system/` — YAML spec directory (entities, capabilities, policies, invariants, modules, flows)
- `app/` — application code directory (includes `app/database/migrations/`)
- `.framework/` — generated framework artifacts
- `docker-compose.yml` — local database container (PostgreSQL/MySQL)
- `Dockerfile` — production multi-stage build
- `.dockerignore` — Docker build context filter
- `.env.example` — documented environment variable template
- `.env.local` — local development environment (gitignored)
- `.gitignore` — comprehensive ignore rules

### Step 1.5: Start the Local Database

```bash
# Start the database container (skip for SQLite)
docker compose up -d
```

This starts a local database with default credentials (`sysmara:sysmara`).
The connection string is pre-configured in `.env.local` and `sysmara.config.yaml`.

Delete the example specs that `init` creates. You will write your own.

```bash
# Clear example specs — you'll replace them
echo "entities:" > system/entities.yaml
echo "capabilities:" > system/capabilities.yaml
echo "policies:" > system/policies.yaml
echo "invariants:" > system/invariants.yaml
echo "modules:" > system/modules.yaml
echo "flows:" > system/flows.yaml
```

### Step 2: Analyze the Product Description

Read the human's product description. Extract:

1. **Entities** — the nouns (User, Task, Order, Product, etc.)
2. **Capabilities** — the verbs/operations (create_user, assign_task, place_order)
3. **Policies** — who can do what (only admins can delete, owners can edit their own)
4. **Invariants** — rules that must always hold (email must be unique, stock cannot be negative)
5. **Modules** — logical groupings of related entities and capabilities
6. **Flows** — multi-step workflows (checkout flow, onboarding flow)

### Step 3: Write Entity Specs

File: `system/entities.yaml`

```yaml
entities:
  - name: task                    # <snake_case_singular>
    description: A unit of work in a workspace   # <one sentence>
    module: tasks                 # <module_name>
    fields:
      - name: id
        type: string
        required: true
        description: Unique identifier
      - name: title               # <field_name>
        type: string              # string | number | boolean | date | datetime | integer | float | decimal | uuid | enum | text | json
        required: true            # true | false
        description: Short summary of the task
        constraints:              # optional
          - type: maxLength       # min | max | minLength | maxLength | pattern | enum | unique
            value: 200            # a number, a string, or a list of strings (for enum)
            message: Title must be at most 200 characters   # optional
      - name: created_at
        type: datetime
        required: true
    invariants:                   # optional — invariant names that apply
      - task_title_not_empty
```

**Decision rules for entities:**
- Always include an `id` field (type: string, required: true)
- Always include `created_at` (type: datetime, required: true)
- Include `updated_at` if the entity is mutable
- Use snake_case for all names
- Use singular nouns (user, not users)
- Every entity must belong to exactly one module
- Add foreign key fields explicitly (e.g., `workspace_id` on a task entity)

### Step 4: Write Capability Specs

File: `system/capabilities.yaml`

```yaml
capabilities:
  - name: create_task             # <verb_noun>
    description: Creates a task in a workspace
    module: tasks
    entities:
      - task                      # the first entity decides the route (/tasks)
    input:                        # only declared inputs are written on create/update
      - name: title
        type: string              # string | number | boolean | date | object | json
        required: true            # true | false
        description: Short summary of the task
      - name: workspace_id
        type: string
        required: true
    output:
      - name: task
        type: reference           # string | number | boolean | reference
        required: true
        description: The created task
    policies:
      - members_can_create_tasks  # can be empty []
    invariants:
      - task_title_not_empty      # can be empty []
    sideEffects:                  # optional
      - Notifies workspace members
    idempotent: false             # optional: true | false
  # Optional explicit semantics — only when the name does not say what the capability does:
  - name: list_workspace_members
    description: Lists the members of a workspace
    module: workspaces
    entities: [workspace_member]
    input: []
    output: []
    policies: []
    invariants: []
    operation: list               # create | read | list | update | delete | transition | associate | dissociate | custom
    route:
      method: GET                 # GET | POST | PUT | PATCH | DELETE
      path: /workspaces/:id/members   # must start with /
  - name: promote_user
    description: Moves a user to the gold tier
    module: users
    entities: [user]
    input: []
    output: []
    policies: []
    invariants: []
    transition:                   # implies operation: transition
      field: tier                 # a field of the primary entity
      to: gold                    # the target value
```

**Decision rules for capabilities:**
- Name format: `verb_noun` (create_user, get_task, delete_order)
- Standard CRUD verbs: create, get, list, update, delete
- Domain verbs: assign, complete, approve, reject, cancel, archive, publish
- Every capability must reference at least one entity
- Every capability must belong to exactly one module
- `policies` and `invariants` arrays are required (use `[]` if none apply)
- Input fields are what the caller provides. Creates and updates write **only** declared inputs that are entity columns: undeclared columns in the request body (e.g. an `author_id` read by an `is_owner` policy) are dropped, and keys unknown to both the entity and the inputs are a 400. Declare every field a client may set, including `id` on create if clients choose ids (otherwise one is generated). Values are type-checked against the column (400 on a mismatch)
- Associates (`tag_`, `link_`, `invite_`) follow the same rule on the **link** entity: declare the link fields a client may set (e.g. `tag_id`). The owner foreign key (`<owner>_id`, e.g. `post_id`) is always taken from the route `:id`, the record the policies were checked against; a body value for it is ignored, so do not declare it as an input
- Output fields are what the capability returns: responses contain only declared outputs that are entity columns (an output naming no column, such as an entity-typed wrapper, returns the whole record). List capabilities accept filters only for declared inputs

**Routes and operations (verb → route conventions):**

The capability name decides the operation and the HTTP route. `sysmara start`, the generated `app/server.ts`, scaffolded handlers and the ORM all use the same rules (`resolveCapability()`), so they always agree. Prefixes include the trailing underscore (`add_` matches `add_member`, not `addendum_post`). `<plural>` is the **first** entity in `entities` plus `s`, and that entity is the one the capability reads or writes.

| Name prefix | Operation | Route |
|---|---|---|
| `create_`, `add_`, `register_` | `create` | `POST /<plural>` |
| `list_`, `get_all_`, `search_` | `list` | `GET /<plural>` |
| `get_`, `find_`, `fetch_` | `read` | `GET /<plural>/:id` |
| `update_`, `edit_`, `modify_` | `update` | `PUT /<plural>/:id` |
| `delete_`, `remove_`, `deactivate_` | `delete` | `DELETE /<plural>/:id` |
| `publish_`, `archive_`, `approve_`, `reject_`, `submit_`, `moderate_`, `flag_`, `unflag_`, `suspend_`, `activate_`, `close_`, `reopen_`, `cancel_`, `verify_`, `complete_`, `assign_`, `block_`, `unblock_`, `ban_`, `unban_`, `lock_`, `unlock_`, `pin_`, `unpin_`, `feature_`, `unfeature_`, `hide_`, `unhide_` | `transition`: sets `status` (`publish_` → `published`, `approve_` → `approved`, `submit_*_for_review` → `in_review`, …) | `PATCH /<plural>/:id/<verb>` |
| `tag_`, `link_`, `invite_` | `associate`: creates a record in the **link** entity | `POST /<owner plural>/:id/<verb>` |
| `untag_`, `unlink_`, `kick_` | `dissociate`: deletes the link record named by the body `id` | `POST /<owner plural>/:id/<verb>` |
| anything else | `custom`: **not served generically** (501 until you implement it) | `POST /<name-with-dashes>` |

Association capabilities route under their **owning** entity, not under a join entity: the owner is the entity named after the verb (`tag_post` → `post`), otherwise the entity the others refer to (by name, `post_tag` → `post`, or by a `<entity>_id` field). Rows are created in or deleted from the **link** entity: a join entity such as `post_tag`, otherwise one that refers to the owner. `tag_post` with `entities: [post_tag, post, tag]` is `POST /posts/:id/tag`; the `:id` post is loaded for policies, and the body `id` of a dissociate names the `post_tag` row to delete. `resolveAssociation()` (from `@sysmara/core/model`) returns `{ owner, link }`. A dissociate deletes the link row named by the body `id` only if its `<owner>_id` is the route `:id` (otherwise 404). A status transition sets only its field; other body fields are ignored.

For each entity you typically need:
```
create_<entity>  — POST /<plural>
get_<entity>     — GET /<plural>/:id
list_<entities>  — GET /<plural>
update_<entity>  — PUT /<plural>/:id
delete_<entity>  — DELETE /<plural>/:id
```

Plus domain-specific capabilities, e.g. `complete_task` (PATCH /tasks/:id/complete) or `process_payment` (custom, POST /process-payment, `operation: custom`).

**When to declare `operation`, `route` or `transition`:** only when inference is wrong. Explicit fields always win over the name.
- A capability whose name matches no verb is `custom`. Custom capabilities are **not served generically**: `sysmara start` answers 501 `NOT_IMPLEMENTED`, and the scaffold writes a stub that throws `NotImplementedError` for you to implement in Step 11. Warning **AX703** lists every custom capability that declares no `operation`. Resolve each one:
  - if it is really a generic operation, declare it: `escalate_request` → `operation: transition` plus `transition: { field: status, to: escalated }`; a nested list → `operation: list` plus `route: { method: GET, path: /workspaces/:id/members }`;
  - if it needs your own code (notifications, payments, uploads), declare `operation: custom` and implement its handler
- An explicit route names its record parameter `:id` or `:<entity>_id` (a single parameter also works). **AX704** (warning) flags a record operation whose route has several parameters and none of these
- A status change with a non-standard field or value: `transition: { field: tier, to: gold }`
- Two capabilities that resolve to the same method and path are error **AX701**, and so is a capability on a built-in route (`GET /health`, `GET /_sysmara/routes`). Give one of them an explicit `route`. Path parameter names do not matter: `/posts/:id` and `/posts/:postId` collide
- Cross-validation rejects a `transition.field` that is not a field of the primary entity, a `transition` on a non-transition `operation`, and `operation: transition` without a declared or inferable target
- `sysmara explain capability <name>` shows the resolved operation and route, and whether they were inferred or declared

### Step 5: Write Policy Specs

File: `system/policies.yaml`

```yaml
policies:
  - name: members_can_create_tasks    # <descriptive_policy_name>
    description: Workspace members can create tasks
    actor: workspace_member           # descriptive label, not evaluated
    capabilities:
      - create_task
    conditions:
      - field: actor.roles            # actor.role | actor.id | resource.owner_id | input.x | action
        operator: has_role            # eq | neq | in | not_in | exists | is_owner | has_role
        value: member                 # a string, a list of strings, or a reference such as actor.id
    effect: allow                     # allow | deny
```

**Decision rules for policies:**
- `actor` is a required, descriptive label for the role or identity type the policy is about (authenticated_user, admin, workspace_member). It is **not evaluated**: only `conditions` and `effect` decide access, so express the role check as a condition (`actor.roles has_role admin`)
- `effect: allow` — grants access when **all** its conditions match
- `effect: deny` — blocks access when **all** its conditions match
- Use `has_role` or `in` on `actor.role` for role-based access
- Use `is_owner` for ownership: `field: actor.id`, `operator: is_owner`, `value: resource.<owner_field>` (a bare `<owner_field>` means the same)
- Group capabilities that share the same access rules under one policy
- A capability lists the policies that apply to it in its own `policies` array. That list decides enforcement; the policy's `capabilities` list is documentation

**How policies are enforced** (`sysmara start` and generated handlers use the same runtime, so they always agree):
1. **Deny wins.** Any listed `deny` policy whose conditions all match forbids the request, even if an `allow` policy matches too
2. **Allows are OR-ed.** If the capability lists `allow` policies, at least one of them must match. A capability with only `deny` policies is open to everyone the denies do not match
3. **No policies = open.** A capability with `policies: []` is public
4. **Fail-closed.** An undefined policy name or an unknown operator never grants access. A violation is HTTP 403 `FORBIDDEN` with `Policy violation: <policy>`

**Condition fields:**
- `actor.*` / `caller.*` / `user.*` — the actor: `id`, `role`/`roles` (the role list from `X-Actor-Roles`), anything else from `actor.attributes`
- `input.*`, `params.*`, `query.*`, `request.method`, `request.path` — the request. `action` is the capability name
- `resource.*` — the record the capability targets. For `read`, `update`, `delete`, `transition`, `associate` and `dissociate` capabilities, the record of the **first** entity (for associations, the owning entity) whose id is the `:id` route parameter (or a body `id`, not for associations) is loaded **before** policies run
- String values starting with one of these prefixes are references, e.g. `value: actor.id`

**Resource conditions — what to expect:**
- Order: load record → policies (403) → missing id (400) → missing record (404). An actor who is not permitted gets 403 whether or not the record exists. Only a `deny` that depends on the record's own data can reveal to the denied actor that the record exists
- `create` and `list` have no record: `resource.*` resolves to nothing there. An `allow` on `resource.*` never matches (nobody gets in through it) and a `deny` on `resource.*` never fires. For lists, require the owner filter instead: `query.author_id eq actor.id` only lets callers list with `?author_id=<their id>`, and list handlers filter by query parameters
- `resource` is the primary entity's own row. Relation paths such as `resource.workspace.owner_id` are not loaded: they resolve to nothing, so an `allow` on them never matches and a `deny` on them never fires. Put the owner field on the entity itself or check it in the handler
- **Absent values**: a condition whose field or referenced value resolves to nothing is false for every operator except `exists: false`, including `neq` and `not_in`. A deny never fires on data that was not loaded
- A `custom` capability loads no record: its hand-written handler enforces `wiring.policies` itself (with `authorizeRecord` if it targets a record). If it is really a transition or another generic operation on a record, declare that `operation` instead
- **AX702** (warning) flags every `resource.*` path that can never see data: on create/list capabilities, on routes without `:id` and without an `id` input, and relation paths

### Step 6: Write Invariant Specs

File: `system/invariants.yaml`

```yaml
invariants:
  - name: task_title_not_empty        # <descriptive_invariant_name>
    description: A task always has a title
    entity: task
    rule: title must not be empty     # human-readable rule statement
    severity: error                   # error | warning
    enforcement: runtime              # runtime | compile | both
```

**Decision rules for invariants:**
- Uniqueness constraints: `email_must_be_unique`, `slug_must_be_unique`
- Required field constraints: `title_must_not_be_empty`
- Business rules: `stock_must_be_positive`, `order_total_must_match_items`
- Referential rules: `task_assignee_must_be_workspace_member`
- `severity: error` — violations block the operation
- `severity: warning` — violations are logged but allowed
- `enforcement: runtime` — checked at execution time
- `enforcement: compile` — checked at build time
- `enforcement: both` — checked at both

### Step 7: Write Module Specs

File: `system/modules.yaml`

```yaml
modules:
  - name: <module_name>
    description: <module responsibility>
    entities:
      - <entity_name>
    capabilities:
      - <capability_name>
    allowedDependencies:
      - <other_module_name>  # can be empty []
    forbiddenDependencies:
      - <other_module_name>  # can be empty []
    owner: <team_or_person>  # optional
```

**Decision rules for modules:**
- Group by domain (auth, billing, tasks, users, workspaces)
- Every entity must appear in exactly one module's `entities` list
- Every capability must appear in exactly one module's `capabilities` list
- `allowedDependencies` lists modules this module may call
- `forbiddenDependencies` lists modules this module must never call
- No circular dependencies between modules
- A module's entity list must match what's declared in `entities.yaml` for those entities

### Step 8: Write Flow Specs (Optional)

File: `system/flows.yaml`

```yaml
flows:
  - name: onboard_workspace           # <flow_name>
    description: Creates a workspace and its first member
    trigger: create_workspace         # a capability name
    module: workspaces
    steps:
      - name: create_workspace
        action: create_workspace      # a capability name
        onFailure: abort              # abort | skip | retry | compensate
        compensation: delete_workspace   # optional: undoes THIS step if a LATER step fails with onFailure: compensate
      - name: add_owner
        action: add_workspace_member
        onFailure: compensate
        condition: 'context.input.role === "admin"'   # optional
```

**Decision rules for flows:**
- Flows model multi-step business processes
- `trigger` must be a declared capability name
- Each step's `action` should be a declared capability
- `onFailure` strategies:
  - `abort` — stop the flow immediately
  - `skip` — continue to the next step
  - `retry` — retry with exponential backoff (up to 3 times)
  - `compensate` — undo the steps that already completed: run their `compensation` capabilities in reverse order. The failing step itself did not complete, so its own `compensation` is not run
- `compensation` is the undo action for its own step and is used only when a later step fails with `onFailure: compensate` — whatever that step's own `onFailure` is. It is never required: give one to every step whose effect must be rolled back (e.g. `create_workspace` → `delete_workspace`); a final step that only sends a notification needs none
- Conditions use the expression format: `context.input.<field>`, `context.stepOutputs.<step>.<field>`

### Step 9: Validate

```bash
sysmara validate
```

This parses all YAML specs, validates them with the Zod schemas, and runs **cross-validation** (`crossValidate`). It does not run the AX diagnostics engine; `sysmara build` and `sysmara doctor` do (Step 10). Fix all errors before proceeding. Codes `sysmara validate` reports:

| Code | Severity | Meaning | Fix |
|------|----------|---------|-----|
| `SPEC_YAML_PARSE_ERROR` | error | A spec file is not valid YAML | Fix the YAML syntax at the reported line |
| `SPEC_VALIDATION_ERROR` | error | A spec item does not match the schema (missing/wrongly typed field, invalid enum value) | Add or fix the field named in the message |
| `SPEC_EMPTY_FILE`, `SPEC_FILE_READ_ERROR` | warning/error | A spec file is empty or unreadable | Fill in or fix the file |
| `SPEC_DIR_NOT_FOUND`, `SPEC_DIR_NOT_DIRECTORY` | error | `specDir` in `sysmara.config.yaml` does not point at a directory | Fix `specDir` or create `system/` |
| `DUPLICATE_NAME` | error | Two entities/capabilities/policies/invariants/modules/flows share a name | Rename the duplicate |
| `UNRESOLVED_ENTITY_REF` | error | A capability, invariant or module names an undefined entity | Define the entity or fix the name |
| `UNRESOLVED_CAPABILITY_REF` | error | A policy, module or flow trigger names an undefined capability | Define the capability or fix the name |
| `UNRESOLVED_POLICY_REF` / `UNRESOLVED_INVARIANT_REF` | error | A capability (or entity) lists an undefined policy/invariant | Define it or remove the reference |
| `UNRESOLVED_MODULE_REF` | error (warning in `forbiddenDependencies`) | An entity, capability, flow or module dependency names an undefined module | Define the module or fix the name |
| `UNRESOLVED_STEP_ACTION` / `UNRESOLVED_COMPENSATION_REF` | error | A flow step's `action` / `compensation` is not a declared capability | Declare the capability or fix the name |
| `FORBIDDEN_DEPENDENCY_VIOLATION` | error | A module lists the same module as allowed and forbidden | Remove it from one list |
| `MODULE_DEPENDENCY_CYCLE` | error | Modules depend on each other in a cycle | Break the cycle |
| `INCONSISTENT_CAPABILITY_OPERATION` | error | `transition` declared on a non-`transition` operation | Remove `transition` or set `operation: transition` |
| `MISSING_TRANSITION_TARGET` | error | `operation: transition` with no declared or inferable target | Declare `transition: { field, to }` |
| `UNRESOLVED_TRANSITION_FIELD` | error | `transition.field` is not a field of the primary entity | Fix the field name or add the field |
| `ORPHAN_ENTITY` / `ORPHAN_CAPABILITY` | warning | Not listed in any module | Add it to a module's `entities` / `capabilities` |

### Step 10: Build

```bash
sysmara build
```

This runs the full pipeline:
1. Parse + validate all specs
2. Cross-validate references
3. Build system graph (`system-graph.json`) and system map (`system-map.json`)
4. Compile capabilities → generate route types, test scaffolds, metadata and the **capability wiring** in `app/generated/` (rewritten on every build)
5. Scaffold starter implementation files in `app/` (entities, capabilities, policies, invariants, services)
6. Generate database schema in `app/database/` (if database is configured in `sysmara.config.yaml`)
7. Run diagnostics

The database schema is auto-generated from your entity specs — no separate `sysmara db generate` call needed during bootstrap.

By default `sysmara build` scaffolds **working** handlers; `sysmara build --no-implement` (or a project created with `sysmara init --no-implement`) scaffolds TODO stubs instead. `sysmara scaffold` on its own always writes TODO stubs. Existing files in `app/` are never overwritten.

Diagnostics run by `sysmara build` and `sysmara doctor` (`--json` for machine-readable output). Errors fail the build:

| Code | Severity | Meaning | Fix |
|------|----------|---------|-----|
| AX101–AX106 | error | Duplicate entity / capability / policy / invariant / module / flow name | Rename the duplicate |
| AX201, AX202, AX203 | error | Capability references an undefined entity / policy / invariant | Define it or fix the reference |
| AX204 | error | Policy references an undefined capability | Define the capability or fix the reference |
| AX205 | error | Invariant references an undefined entity | Define the entity or fix the reference |
| AX206, AX207 | error | Flow trigger / step `action` is not a declared capability | Declare the capability or fix the name |
| AX208, AX209 | error | Module lists an undefined entity / capability | Define it or remove it from the module |
| AX210 | error | Flow step `compensation` is not a declared capability (the step could never be compensated) | Declare the capability or fix the name |
| AX301 | error | Module lists the same dependency as allowed and forbidden | Remove it from one list |
| AX302 | error | Circular module dependency | Break the cycle |
| AX303 | error | Module depends on an undefined module | Define the module or remove the dependency |
| AX304 | error | Capability uses an entity outside its module boundary | Add the entity's module to `allowedDependencies`, or move the entity |
| AX401, AX402 | warning | Entity / capability not assigned to any module | Add it to a module |
| AX403 | warning | Policy does not govern any valid capability | Point its `capabilities` at existing capabilities, or remove the policy |
| AX404 | warning | Invariant references a non-existent entity | Define the entity or fix the invariant's `entity` |
| AX501 | warning | A `generated` safe-edit zone has no file in the generated manifest | Rebuild, or fix the zone `path` |
| AX502 | warning | Safe-edit zone and generated manifest disagree on a file's zone | Align the zone declaration with the manifest |
| AX505 | warning (`sysmara doctor` only) | An editable file was scaffolded for an older layout (no `Scaffolded-By` stamp, or one older than 0.9.0) | Move it aside, run `sysmara build`, port your edits (see `docs/upgrading.md`) |
| AX602 | error | Module lists itself in `allowedDependencies` | Remove the self-reference |
| AX701 | error | Two capabilities resolve to the same method and path, or one shadows `GET /health` / `GET /_sysmara/routes` | Give one an explicit `route` |
| AX702 | warning | A policy condition reads `resource.*` where no record is loaded (create/list, no `:id`, relation path) | Use `input.*`/`query.*`/`actor.*`, add `:id` to the route, or store the value on the entity |
| AX703 | warning | A capability matches no verb rule and declares no `operation`, so `sysmara start` answers 501 for it | Declare its `operation` (and `transition`/`route` if needed), or `operation: custom` and implement the handler |
| AX704 | warning | A record operation's explicit route has several parameters and none names the record | Name it `:id` or `:<entity>_id` |

`sysmara start` refuses to serve specs that have diagnostic errors.

### Step 11: Implement Capability Logic

`sysmara build` scaffolds a handler for every capability in `app/capabilities/<name>.ts`. Each exports `handle<PascalName>(ctx)` and `setOrm(orm)`. These files are generated once and are yours to edit; later builds never overwrite them. `app/generated/` is rewritten on every build, so never edit it.

The layout after `sysmara build`:

```
app/
├── capabilities/<name>.ts      editable: the handler; reads its spec data from the wiring
├── policies/<name>.ts          editable: policySpec('<name>') + an enforce hook for your own code
├── invariants/<name>.ts        editable: validate<Name>(record), the rule in code
├── entities/<name>.ts          editable: entity type + validator
├── services/<module>.ts        editable: module service (trusted programmatic path)
├── server.ts                   editable: bootstrap only, calls registerCapabilities(server, orm)
└── generated/                  rewritten by every build
    ├── wiring/capabilities/<name>.ts   wiring: policies, plans, defaults, outputs, transition, invariants
    ├── wiring/policies.ts, wiring/index.ts
    ├── handlers-index.ts       capability → handler; registerCapabilities()
    ├── invariants-index.ts     validators by name; checkInvariants()
    └── routes/, metadata/, tests/
```

Handlers do the CRUD, transition or association work their operation implies and read everything else from `wiring`, so editing the YAML (policies, inputs, outputs, invariants, new capabilities) takes effect on the next `sysmara build` without touching these files. Keep the calls that use `wiring` when you edit a handler:

```typescript
// app/capabilities/update_task.ts (scaffolded, then edited)
import type { HandlerContext } from '@sysmara/core';
import { SysmaraORM, authorizeRecord, pickWritableInput, projectOutput } from '@sysmara/core';
import type { UpdateTaskOutput } from '../generated/routes/update_task.js';
import { wiring } from '../generated/wiring/capabilities/update_task.js';
import { checkInvariants } from '../generated/invariants-index.js';
import type { Task } from '../entities/task.js';
// ... (getOrm / setOrm as scaffolded)

export async function handleUpdateTask(ctx: HandlerContext): Promise<UpdateTaskOutput> {
  const orm = getOrm(ctx);
  const repo = orm.repository<Task>(wiring.entity, wiring.capability);
  // Loads the task, enforces wiring.policies with it as `resource` (403), then 400/404
  const { id, record } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

  // Only declared, type-checked inputs are written
  const data = pickWritableInput(ctx.body, wiring.updatePlan);
  // Your business logic here
  // Invariants are checked on the row as it would be stored, before writing (422)
  checkInvariants(wiring.invariants, { ...record, ...data });

  const result = await repo.update(id, data as Partial<Task>);
  return projectOutput(result, wiring.outputFields) as unknown as UpdateTaskOutput;
}
```

Create and list handlers have no target record and call `enforcePolicies(wiring.policies, ctx.actor, policyContextFor(ctx))` instead. Custom capabilities (`operation: custom`) get a stub that throws `NotImplementedError` (501): write their logic there, and call the same helpers.

Implement each invariant's rule in `app/invariants/<name>.ts` (`validate<Name>(record)` returns `null` or a violation). Generated create, update, transition and associate handlers run the runtime invariants of the record before writing; an `error` violation is HTTP 422 `INVARIANT_VIOLATION` and nothing is stored. `sysmara start` does not run invariants.

If a capability's `operation` changes, move its handler aside and rebuild: the operation is the one thing the scaffold fixes. `sysmara doctor` reports **AX505** for editable files scaffolded for an older layout (see `docs/upgrading.md`).

### Step 12: Write Tests

Generated test scaffolds are in `app/generated/tests/<name>.test.ts`. Extend them in `app/tests/`:

```typescript
// app/tests/create_user.test.ts
import { describe, it, expect } from 'vitest';

describe('create_user', () => {
  it('should create a user with valid input', async () => {
    // Test implementation
  });

  it('should reject duplicate emails', async () => {
    // Test invariant: email_must_be_unique
  });

  it('should enforce admin-only policy', async () => {
    // Test policy: admin_creation_policy
  });
});
```

Run tests:

```bash
npx vitest run
```

### Step 13: Start the Server

Either way, every capability is served at the route from the verb → route table in Step 4, and the same policies authorize the same requests. Custom capabilities answer 501 until their handler is implemented; only the generated app runs your handlers and invariants.

**Option A — no code: `sysmara start`.** Parses the specs, connects to the configured database, applies the schema and auto-wires a generic handler for every capability:

```bash
npx sysmara start            # --port <n>, --host <h>, --no-schema
```

**Option B — the generated app: `app/server.ts`.** `sysmara build` writes `app/server.ts`, a bootstrap that calls the generated `registerCapabilities(server, orm)`: it registers your handlers from `app/capabilities/` at the same routes, and picks up capabilities added later after `sysmara build`. The generated project compiles it with `tsc` and runs the output:

```bash
npm run build    # sysmara build && tsc -p tsconfig.json → dist/app/server.js
npm start        # NODE_ENV=production node dist/app/server.js
```

Both identify the caller from the `X-Actor-Id` and `X-Actor-Roles` (comma-separated) headers, via `headerActorExtractor` from `@sysmara/core`. Without them the caller is `anonymous` with no roles. These headers are client-supplied and trusted as sent: any caller can claim any id and role. Use `sysmara start` for development or behind a trusted network; for production put an authenticating proxy in front (which sets the headers and strips client-sent ones) or pass your own `actorExtractor` to `SysmaraServer` (e.g. one that verifies a JWT).

Verify:

```bash
curl http://localhost:3000/health
# → {"status":"ok","uptime":...}
curl -H 'X-Actor-Id: u1' -H 'X-Actor-Roles: admin' http://localhost:3000/tasks
curl http://localhost:3000/_sysmara/routes   # every registered route
```

## Validation Checklist

Before reporting completion, verify:

- [ ] `sysmara validate` passes with 0 errors
- [ ] `sysmara build` completes successfully
- [ ] Every entity has an `id` and `created_at` field
- [ ] Every entity belongs to exactly one module
- [ ] Every capability belongs to exactly one module
- [ ] Every capability's `entities` list only references entities in the same module or allowed dependencies
- [ ] Every policy references capabilities that exist
- [ ] Every invariant references an entity that exists
- [ ] No circular module dependencies
- [ ] Module `entities` and `capabilities` lists match what's declared in the spec files
- [ ] Flow triggers and step actions reference existing capabilities
- [ ] No two capabilities resolve to the same route (`sysmara build` or `sysmara doctor` reports no AX701)
- [ ] Every non-public capability lists at least one `allow` policy; `resource.*` conditions are only used on capabilities that target an existing record (`sysmara build` or `sysmara doctor` reports no AX702)
- [ ] Database container starts (`docker compose up -d`) — skip for SQLite
- [ ] Database schema generated in `app/database/`
- [ ] Tests pass
- [ ] Server starts and `/health` returns 200

## Common Mistakes

1. **Using plural entity names** — Use `user` not `users`. Module names are plural (`users`), entity names are singular (`user`).

2. **Forgetting the `actor` field on policies** — Every policy needs an `actor` string. It only labels the policy; access is decided by `conditions`.

3. **Empty arrays vs missing fields** — `policies: []` and `invariants: []` are required on capabilities even when empty. Do not omit them.

4. **Mismatched module references** — If an entity says `module: tasks` then it must appear in the `tasks` module's `entities` list in `modules.yaml`.

5. **Circular module dependencies** — Module A depends on B and B depends on A. Refactor to break the cycle.

6. **Missing constraint `type` field** — Constraints need `type`, `value`, and optionally `message`.

7. **Flow step actions that don't exist** — Every step `action` should reference a declared capability.

8. **Invariant without matching entity** — The `entity` field on an invariant must reference an existing entity.

9. **Route collisions (AX701)** — e.g. `find_task` and `get_task` both resolve to `GET /tasks/:id`. Rename one or give it an explicit `route`.

10. **Expecting `resource.*` to work on create/list** — there is no record there: an `allow` on `resource.*` locks everyone out and a `deny` on it never fires.

11. **Listing a policy only in the policy's `capabilities`** — enforcement follows each capability's own `policies` array.

12. **Requiring a compensation on the failing step** — `onFailure: compensate` undoes the steps that already completed; give `compensation` to the steps whose effects must be undone.

13. **Leaving AX703 unresolved** — a capability named outside the verb table (`process_payment`, `escalate_request`) answers 501. Declare its `operation` (`transition`, `custom`, …).

14. **Declaring the owner foreign key on an associate** — `post_id` on `tag_post` comes from the route `:id`; a body value is ignored.

## Quick Reference: Field Types

Entity fields: `string`, `number`, `integer`, `float`, `decimal`, `boolean`, `date`, `datetime`, `timestamp`, `uuid`, `enum`, `text`, `json`, `boolean[]`, `string[]`, `number[]`

Capability input/output fields: `string`, `number`, `boolean`, `date`, `object`, `json`, `reference`

## Quick Reference: All CLI Commands

```bash
sysmara init [--db postgresql|mysql|sqlite] [--orm sysmara-orm|prisma|drizzle|typeorm] [--no-implement]
                                      # Create project with DB, Docker, and env files
                                      # (--db also accepts pg and postgres for postgresql;
                                      #  --no-implement: TODO stubs now and in npm build scripts)
sysmara validate                      # Parse + cross-validate all specs
sysmara build [--no-implement]        # Full build pipeline (working handlers by default)
sysmara scaffold                      # Write missing app/ files as TODO stubs
sysmara start [--port n] [--host h] [--no-schema]
                                      # Serve all capabilities (auto-wired, policies enforced)
sysmara compile                       # Compile capabilities only
sysmara graph                         # Generate system graph + map
sysmara doctor                        # Comprehensive health check (includes diagnostics)
sysmara add <type> <name>             # Add a spec stub (entity|capability|policy|invariant|module|flow)
sysmara explain <type> <name>         # Deep-dive explanation (capability|invariant|module)
sysmara impact <type> <name>          # Impact analysis (capability|entity)
sysmara check boundaries              # Module boundary check
sysmara plan create <title>           # Create a change plan skeleton
sysmara plan show <file>              # Display a change plan
sysmara flow list                     # List all flows
sysmara flow validate <name>          # Validate a flow
sysmara flow run <name> --input <json> # Execute a flow
sysmara flow log                      # Show the flow execution log summary
sysmara db generate                   # Generate DB schema files
sysmara db migrate                    # Write a baseline migration (SQL + impact plan)
sysmara db status                     # Show configured adapter/provider and registered adapters
sysmara help                          # Show help (--help / -h after any command also shows it)
sysmara --version                     # Show the CLI version (-v)
```

Add `--json` to most commands for machine-readable output. Flags a command does not accept are reported as a warning and ignored.

## Example: Full Bootstrap from One Prompt

Human prompt: *"Build a task manager with workspaces, tasks, and user roles"*

The AI agent should:
1. Run `npx @sysmara/core init`
2. Create entities: `user`, `workspace`, `task`, `workspace_member`
3. Create capabilities: `create_user`, `get_user`, `create_workspace`, `get_workspace`, `list_workspaces`, `create_task`, `get_task`, `list_tasks`, `update_task`, `delete_task`, `assign_task`, `complete_task`, `invite_member`
4. Create policies: `workspace_member_policy`, `task_owner_policy`, `admin_full_access`
5. Create invariants: `email_must_be_unique`, `task_title_required`, `unique_workspace_slug`
6. Create modules: `auth`, `workspaces`, `tasks`
7. Create flows: `task_lifecycle` (create → assign → complete)
8. Run `sysmara validate` → fix any errors
9. Run `sysmara build` → verify success
10. Implement capability handlers
11. Wire up HTTP routes
12. Run tests
13. Start server
