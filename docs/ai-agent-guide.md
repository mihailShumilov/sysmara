# AI Agent Guide for SysMARA

## What is SysMARA?

SysMARA (Model / Architecture / Runtime Abstraction) is a backend framework where every architectural decision is expressed as machine-readable YAML. Instead of writing code first and documenting later, you declare the entire system — entities, capabilities, policies, invariants, module boundaries, and workflows — in YAML specs. Then the framework validates, compiles, and enforces those specs.

The key difference: SysMARA treats AI agents as the primary implementors. Humans define boundaries. AI implements within them.

## Why This Works

Traditional frameworks encode architecture implicitly — in folder conventions, inheritance hierarchies, middleware chains, and tribal knowledge. An AI agent reading an Express.js codebase has to reverse-engineer the architecture from scattered files, comments, and patterns. It can guess wrong. It can violate constraints it never knew existed.

SysMARA inverts this. The architecture is the input, not the output. An AI agent reads `system/entities.yaml` and knows every entity, every field, every constraint. It reads `system/modules.yaml` and knows exactly which modules can depend on which. It reads `system/policies.yaml` and knows who can do what. There is no guessing.

This works because:

1. **Machine-readable specs eliminate ambiguity.** YAML is not prose. `invariants: [email_must_be_unique]` is a testable statement, not a suggestion in a README.

2. **Cross-validation catches mistakes before runtime.** If a capability references a non-existent entity, `sysmara build` fails immediately. The AI agent doesn't need to deploy and test to find the error.

3. **Module boundaries prevent architectural drift.** The framework physically prevents module A from calling module B unless B is in A's `allowedDependencies`. An AI agent literally cannot violate the boundary.

4. **Impact analysis tells the AI what its change will break.** Before modifying an entity, `sysmara impact entity <name>` shows every capability, policy, invariant, flow, and test affected. The AI can make informed decisions.

5. **The capability compiler generates boilerplate.** Route handlers, test scaffolds, and metadata are generated from specs. The AI only writes business logic — the part that actually requires intelligence.

## The One-Prompt Workflow

A human writes one prompt. An AI agent turns it into a working SysMARA project.

```
Human: "Build a task manager with workspaces, tasks, and user roles"

AI Agent:
  1. Reads BOOTSTRAP.md
  2. Runs `npx @sysmara/core init`
  3. Analyzes the prompt → extracts entities, capabilities, policies
  4. Writes all YAML specs in system/
  5. Runs `sysmara build` → validates everything
  6. Implements capability handlers in app/capabilities/ (scaffolded by the build)
  7. Checks routes: every capability's route comes from its name or its explicit `route`
  8. Runs tests
  9. Starts server → API is live
```

The full protocol is documented in [BOOTSTRAP.md](../BOOTSTRAP.md) (for AI agents) and [one-prompt-workflow.md](./one-prompt-workflow.md) (step-by-step with prompts).

## Spec Types at a Glance

| Spec | File | Purpose |
|------|------|---------|
| Entities | `system/entities.yaml` | Domain objects with typed fields and constraints |
| Capabilities | `system/capabilities.yaml` | Operations with inputs, outputs, policies, invariants |
| Policies | `system/policies.yaml` | Access control — who can invoke which capabilities |
| Invariants | `system/invariants.yaml` | Business rules that must always hold true |
| Modules | `system/modules.yaml` | Logical groupings with dependency boundaries |
| Flows | `system/flows.yaml` | Multi-step workflows with failure handling |
| Safe Edit Zones | `system/safe-edit-zones.yaml` | File ownership and edit permissions |
| Glossary | `system/glossary.yaml` | Domain term definitions |

## Capability Semantics: Operations and Routes

Every capability resolves to an **operation** (`create`, `read`, `list`, `update`, `delete`, `transition`, `associate`, `dissociate`, `custom`) and an **HTTP route**. `sysmara start`, the generated `app/server.ts`, the scaffolded handlers and the ORM all resolve them the same way, with `resolveCapability()`. By default both come from the name prefix:

| Name prefix | Operation | Route |
|---|---|---|
| `create_`, `add_`, `register_` | `create` | `POST /<plural>` |
| `list_`, `get_all_`, `search_` | `list` | `GET /<plural>` |
| `get_`, `find_`, `fetch_` | `read` | `GET /<plural>/:id` |
| `update_`, `edit_`, `modify_` | `update` | `PUT /<plural>/:id` |
| `delete_`, `remove_`, `deactivate_` | `delete` | `DELETE /<plural>/:id` |
| `publish_`, `archive_`, `approve_`, `reject_`, `submit_`, `cancel_`, `complete_`, `assign_`, … (28 status verbs) | `transition` (sets `status`) | `PATCH /<plural>/:id/<verb>` |
| `tag_`, `link_`, `invite_` | `associate` | `POST /<owner plural>/:id/<verb>` |
| `untag_`, `unlink_`, `kick_` | `dissociate` | `POST /<owner plural>/:id/<verb>` |
| anything else | `custom`: not served generically (501 until its handler is implemented; AX703 until it declares `operation`) | `POST /<name-with-dashes>` |

`<plural>` is the first entry of `entities` plus `s`. For associations it is the owning entity: `tag_post` with `entities: [post_tag, post, tag]` is `POST /posts/:id/tag`, and rows go to the link entity `post_tag` (see `resolveAssociation()`). The full list of status verbs and their target values is in [BOOTSTRAP.md](../BOOTSTRAP.md#step-4-write-capability-specs).

When a name does not describe what a capability does, declare it. These optional fields always override inference:

```yaml
capabilities:
  - name: list_workspace_members
    description: Lists the members of a workspace
    module: workspaces
    entities: [workspace_member]
    input: []
    output: []
    policies: []
    invariants: []
    operation: list
    route: { method: GET, path: /workspaces/:id/members }
  - name: promote_user
    description: Moves a user to the gold tier
    module: users
    entities: [user]
    input: []
    output: []
    policies: []
    invariants: []
    transition: { field: tier, to: gold }   # implies operation: transition
```

Run `sysmara explain capability <name>` to see the resolved operation, route and transition, and for each whether it was inferred or declared. **AX703** (warning) lists custom capabilities without an `operation`; **AX704** (warning) flags a record operation whose explicit route has several parameters and none named `:id` or `:<entity>_id`. **AX701** (error) reports two capabilities with the same method and path (parameter names are ignored), or a capability that shadows `GET /health` or `GET /_sysmara/routes`. Fix it with an explicit `route`.

## Policy Enforcement

The same runtime (`enforcePolicies` / `authorizeRecord` in `@sysmara/core`) authorizes `sysmara start` and generated handlers:

- **Deny wins**: a listed `deny` policy whose conditions all match forbids the request.
- **Allows are OR-ed**: if a capability lists `allow` policies, at least one must match. With no policies the capability is open.
- **Fail-closed**: undefined policy names and unknown operators never grant access. A violation is HTTP 403 `FORBIDDEN` (`Policy violation: <name>`).
- **Resource conditions**: capabilities that target an existing record (`read`, `update`, `delete`, `transition`, `associate`, `dissociate`) load the record of their first entity (for associations, the owning entity, e.g. `post` for `tag_post`) by `:id` (or a body `id`, not for associations, whose body `id` names the link row) **before** policies run, and expose it as `resource.*`. `is_owner` compares `actor.id` with `value: resource.<owner_field>` (a bare `<owner_field>` means the same). The order is policies (403) → missing id (400) → missing record (404), so unauthorized callers cannot probe which ids exist. `create` and `list` have no record, and relation paths such as `resource.workspace.owner_id` are not loaded. In both cases `allow` conditions on them never match and `deny` conditions on them never fire: a condition on an absent value is false for every operator except `exists: false`, including `neq` and `not_in`. **AX702** (warning) reports such conditions, and also `resource.*` on routes without `:id` (and no `id` input).
- Enforcement follows each capability's own `policies` array.
- A policy's `actor` field is a required, descriptive label; it is not evaluated. Put role and identity checks in `conditions`.
- **The actor is client-supplied.** `sysmara start` and the generated server read it from the `X-Actor-Id` / `X-Actor-Roles` headers, which any client can set. Use `sysmara start` for development or trusted networks; in production put authentication in front, or pass your own `actorExtractor` to `SysmaraServer`.
- **Only declared inputs are written.** Creates and updates persist only body fields declared in the capability's `input` that are entity columns (never `id` on update). Undeclared entity columns such as an owner field are dropped; keys unknown to the entity and the capability are a 400 `VALIDATION_ERROR`.

Actors come from the `X-Actor-Id` / `X-Actor-Roles` headers (`headerActorExtractor`). Replace that extractor for production authentication.

## How to Read a SysMARA Project

When you encounter a SysMARA project for the first time:

1. **Start with `sysmara.config.yaml`** — understand the project name, paths, and database config.

2. **Read `system/modules.yaml`** — this is the table of contents. It tells you what domains exist and how they relate.

3. **Read `system/entities.yaml`** — understand the data model. Every field, every type, every constraint.

4. **Read `system/capabilities.yaml`** — understand what operations exist. This is the API surface.

5. **Read `system/policies.yaml`** — understand the access control model.

6. **Read `system/invariants.yaml`** — understand the business rules.

7. **Read `system/flows.yaml`** — understand the multi-step workflows. `onFailure: compensate` runs the `compensation` of every step that already completed, in reverse order; the failing step's own compensation does not run.

8. **Run `sysmara doctor`** — verify the project is healthy.

9. **Look at `.framework/system-map.json`** — the AI-facing index of the entire system.

## How to Modify a SysMARA Project

Follow the Change Protocol:

1. **Understand the impact first.** Run `sysmara impact <type> <name>` for anything you plan to change.

2. **Modify the specs.** Change the YAML files in `system/`.

3. **Validate.** Run `sysmara validate` to catch reference errors.

4. **Build.** Run `sysmara build` to regenerate everything.

5. **Update implementations.** Modify capability handlers if needed.

6. **Test.** Run tests to verify nothing broke.

Never modify `app/generated/` directly — it gets overwritten on build.

## Example Projects

Three complete example projects are available in `examples/ai-prompts/`:

- **[saas-task-manager](../examples/ai-prompts/saas-task-manager/)** — Task management with workspaces, roles, and assignment workflows
- **[ecommerce-api](../examples/ai-prompts/ecommerce-api/)** — E-commerce with products, orders, inventory, and checkout flow
- **[blog-platform](../examples/ai-prompts/blog-platform/)** — Blog with posts, authors, tags, and moderation workflows

Each example includes the original human prompt and all generated specs.
