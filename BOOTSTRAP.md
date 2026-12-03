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
- Input fields are what the caller provides. Creates and updates write **only** declared inputs that are entity columns: undeclared columns in the request body (e.g. an `author_id` read by an `is_owner` policy) are dropped, and keys unknown to both the entity and the inputs are a 400. Declare every field a client may set, including `id` on create if clients choose ids (otherwise one is generated)
- Output fields are what the capability returns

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
| anything else | `custom` | `POST /<name-with-dashes>` |

Association capabilities route under their **owning** entity, not under a join entity: the owner is the entity named after the verb (`tag_post` → `post`), otherwise the entity the others refer to (by name, `post_tag` → `post`, or by a `<entity>_id` field). Rows are created in or deleted from the **link** entity: a join entity such as `post_tag`, otherwise one that refers to the owner. `tag_post` with `entities: [post_tag, post, tag]` is `POST /posts/:id/tag`; the `:id` post is loaded for policies, and the body `id` of a dissociate names the `post_tag` row to delete. `resolveAssociation()` returns `{ owner, link }`. A status transition sets only its field; other body fields are ignored.

For each entity you typically need:
```
create_<entity>  — POST /<plural>
get_<entity>     — GET /<plural>/:id
list_<entities>  — GET /<plural>
update_<entity>  — PUT /<plural>/:id
delete_<entity>  — DELETE /<plural>/:id
```

Plus domain-specific capabilities, e.g. `complete_task` (PATCH /tasks/:id/complete) or `process_payment` (custom, POST /process-payment).

**When to declare `operation`, `route` or `transition`:** only when inference is wrong. Explicit fields always win over the name.
- A capability whose name matches no verb is `custom` and is served as a read by id at `POST /<name-with-dashes>`. If it lists or nests under a resource, declare it: `operation: list` plus `route: { method: GET, path: /workspaces/:id/members }`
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
- `resource.*` — the record the capability targets. For `read`, `update`, `delete`, `transition`, `associate`, `dissociate` and `custom` capabilities, the record of the **first** entity (for associations, the owning entity) whose id is the `:id` route parameter (or a body `id`, not for associations) is loaded **before** policies run
- String values starting with one of these prefixes are references, e.g. `value: actor.id`

**Resource conditions — what to expect:**
- Order: load record → policies (403) → missing id (400) → missing record (404). An actor who is not permitted gets 403 whether or not the record exists. Only a `deny` that depends on the record's own data can reveal to the denied actor that the record exists
- `create` and `list` have no record: `resource.*` resolves to nothing there. An `allow` on `resource.*` never matches (nobody gets in through it) and a `deny` on `resource.*` never fires. For lists, require the owner filter instead: `query.author_id eq actor.id` only lets callers list with `?author_id=<their id>`, and list handlers filter by query parameters
- `resource` is the primary entity's own row. Relation paths such as `resource.workspace.owner_id` are not loaded: they resolve to nothing, so an `allow` on them never matches and a `deny` on them never fires. Put the owner field on the entity itself or check it in the handler
- **Absent values**: a condition whose field or referenced value resolves to nothing is false for every operator except `exists: false`, including `neq` and `not_in`. A deny never fires on data that was not loaded
- A `custom` capability loads its record only when its route has `:id` (or its input has an `id` field). Give it an explicit route such as `POST /<plural>/:id/<action>`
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

This parses all YAML specs, validates with Zod schemas, and checks cross-references. Fix all errors before proceeding. Common errors:

| Error Code | Meaning | Fix |
|-----------|---------|-----|
| AX101-AX106 | Duplicate name | Rename the duplicate |
| AX201-AX209 | Unresolved reference | Check that referenced entity/capability/policy/invariant/module exists |
| AX301-AX304 | Boundary violation | Fix module dependencies or move capability to correct module |
| AX401-AX404 | Orphan | Add the entity/capability to a module |

### Step 10: Build

```bash
sysmara build
```

This runs the full pipeline:
1. Parse + validate all specs
2. Cross-validate references
3. Build system graph (`system-graph.json`) and system map (`system-map.json`)
4. Compile capabilities → generate route handlers, test scaffolds, metadata in `app/generated/`
5. Scaffold starter implementation files in `app/` (entities, capabilities, policies, invariants, services)
6. Generate database schema in `app/database/` (if database is configured in `sysmara.config.yaml`)
7. Run diagnostics

The database schema is auto-generated from your entity specs — no separate `sysmara db generate` call needed during bootstrap.

### Step 11: Implement Capability Logic

`sysmara build` scaffolds a working handler for every capability in `app/capabilities/<name>.ts`. Each exports `handle<PascalName>(ctx)` and `setOrm(orm)`, and does the CRUD, transition or association work its operation implies. These files are generated once and are yours to edit; later builds never overwrite them. `app/generated/` is overwritten on every build, so never edit it.

Keep the authorization calls at the top of each handler when you edit it:

```typescript
// app/capabilities/update_task.ts (scaffolded, then edited)
import type { HandlerContext } from '@sysmara/core';
import { SysmaraORM, authorizeRecord } from '@sysmara/core';
import { taskOwnerPolicy } from '../policies/task_owner_policy.js';
// ...

export async function handleUpdateTask(ctx: HandlerContext): Promise<UpdateTaskOutput> {
  const orm = getOrm(ctx);
  const repo = orm.repository<Task>('task', 'update_task');
  // Loads the task, enforces policies with it as `resource` (403), then 400/404
  const { id, record } = await authorizeRecord([taskOwnerPolicy], ctx, (recordId) => repo.findById(recordId), { operation: 'update', entity: 'Task' });

  // Your business logic here
  const result = await repo.update(id, { title: (ctx.body as { title: string }).title });
  return result as unknown as UpdateTaskOutput;
}
```

Create and list handlers have no target record and call `enforcePolicies([...], ctx.actor, policyContextFor(ctx))` instead.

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

Either way, every capability is served at the route from the verb → route table in Step 4, and the same policies authorize the same requests.

**Option A — no code: `sysmara start`.** Parses the specs, connects to the configured database, applies the schema and auto-wires a generic handler for every capability:

```bash
npx sysmara start            # --port <n>, --host <h>, --no-schema
```

**Option B — the generated app: `app/server.ts`.** `sysmara build` writes `app/server.ts`. It registers your handlers from `app/capabilities/` at the same routes:

```bash
npx tsx app/server.ts
```

Both identify the caller from the `X-Actor-Id` and `X-Actor-Roles` (comma-separated) headers, via `headerActorExtractor` from `@sysmara/core`. Without them the caller is `anonymous` with no roles. These headers are trusted as sent, so for production pass your own `actorExtractor` to `SysmaraServer` (e.g. one that verifies a JWT).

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

## Quick Reference: Field Types

Entity fields: `string`, `number`, `integer`, `float`, `decimal`, `boolean`, `date`, `datetime`, `timestamp`, `uuid`, `enum`, `text`, `json`, `boolean[]`, `string[]`, `number[]`

Capability input/output fields: `string`, `number`, `boolean`, `date`, `object`, `json`, `reference`

## Quick Reference: All CLI Commands

```bash
sysmara init [--db postgresql|mysql|sqlite] [--orm sysmara-orm|prisma|drizzle|typeorm]
                                     # Create project with DB, Docker, and env files
sysmara validate                      # Validate all specs
sysmara build                         # Full build pipeline
sysmara start [--port n] [--host h] [--no-schema]
                                      # Serve all capabilities (auto-wired, policies enforced)
sysmara compile                       # Compile capabilities only
sysmara graph                         # Generate system graph + map
sysmara doctor                        # Comprehensive health check (includes diagnostics)
sysmara add <type> <name>             # Add a spec stub
sysmara explain <type> <name>         # Deep-dive explanation
sysmara impact <type> <name>          # Impact analysis
sysmara check boundaries              # Module boundary check
sysmara flow list                     # List all flows
sysmara flow validate <name>          # Validate a flow
sysmara flow run <name> --input <json> # Execute a flow
sysmara db generate                   # Generate DB schema
sysmara db migrate                    # Create migration
sysmara db status                     # Show DB status
```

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
