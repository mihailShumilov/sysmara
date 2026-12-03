# One-Prompt Workflow

This document shows the exact workflow from a single human prompt to a fully working SysMARA project — including the AI prompts to use at each step.

## Overview

```
Human prompt → AI reads BOOTSTRAP.md → YAML specs → sysmara build → capability logic → tests → running server
```

## Step-by-Step

### Step 1: Human Writes a Product Description

The human provides a natural language description. It can be as short as one sentence or as detailed as a product spec. Examples:

- *"Build a SaaS task manager with workspaces, tasks, and user roles"*
- *"Build an e-commerce API with products, orders, and inventory management"*
- *"Build a blog platform with posts, authors, tags, and moderation"*

### Step 2: AI Agent Reads BOOTSTRAP.md

Prompt to use with Claude Code, Codex, or any AI coding agent:

```
Read BOOTSTRAP.md in the project root. This contains the complete protocol
for bootstrapping a SysMARA project from a product description.
Follow it exactly.
```

### Step 3: AI Generates All YAML Specs

Prompt:

```
Read BOOTSTRAP.md. Based on this product description:

"[PASTE HUMAN'S PRODUCT DESCRIPTION HERE]"

Generate all SysMARA YAML specs in system/:
- system/entities.yaml — all domain entities with typed fields
- system/capabilities.yaml — all CRUD + domain operations
- system/policies.yaml — access control rules
- system/invariants.yaml — business rules
- system/modules.yaml — module boundaries and dependencies
- system/flows.yaml — multi-step workflows

Follow the spec format exactly as described in BOOTSTRAP.md.
Use snake_case for all names. Entities are singular nouns. Modules are plural.
Every entity needs id and created_at fields.
Every capability needs policies and invariants arrays (use [] if none).
Name capabilities with the verbs from BOOTSTRAP.md Step 4 so their operation
and route are inferred. Where a name does not fit, declare `operation`, `route`
or `transition`.
Put owner fields (e.g. author_id) on the entity itself and use
`is_owner` with `value: resource.<owner_field>` for ownership policies. Use
resource.* conditions only on capabilities that target an existing record.

Run `sysmara validate` to check for errors and fix any before finishing.
```

### Step 4: AI Validates and Builds

Prompt:

```
Run `sysmara build` to validate all specs and generate the system graph,
system map, route handlers, and test scaffolds.

If there are errors, read the diagnostic output, fix the YAML specs, and
rebuild. Repeat until `sysmara build` completes with 0 errors.
For AX701 (two capabilities on the same route), rename one or give it an
explicit `route`. For AX702 (a policy reads resource.* data that is never
loaded), read input.*/query.* instead, give the capability a /<plural>/:id/...
route, or move the field onto the target entity.
```

### Step 5: AI Compiles Route Handlers

This happens automatically as part of `sysmara build`. The compiler generates:
- `app/generated/routes/<capability>.ts` — TypeScript route handler stubs
- `app/generated/tests/<capability>.test.ts` — Vitest test scaffolds
- `app/generated/metadata/<capability>.json` — resolved capability metadata

### Step 6: AI Implements Capability Logic

Prompt:

```
Implement the business logic for each capability.
`sysmara build` has scaffolded app/capabilities/<capability_name>.ts for
each one. Each file exports handle<PascalName>(ctx) and setOrm(orm), and
already does the CRUD/transition work. Edit these files and keep the
authorizeRecord(...) / enforcePolicies(...) call at the top of each handler.

The handle function receives a HandlerContext with:
- ctx.params — URL parameters
- ctx.query — query string parameters
- ctx.body — request body
- ctx.actor — authenticated user info
- ctx.capability — capability name

Return the output matching the capability's output spec.
Follow the patterns in BOOTSTRAP.md (Step 11).
```

### Step 7: AI Writes and Runs Tests

Prompt:

```
Write tests for each capability in app/tests/.
Test scaffolds have been generated in app/generated/tests/.
Extend them with real test cases:
- Happy path for each capability
- Policy enforcement (unauthorized access should fail)
- Invariant enforcement (violating invariants should fail)

Run `npx vitest run` and fix any failures.
```

### Step 8: AI Starts the Server

Prompt:

```
Start the generated server: `npm run build && npm start` (app/server.ts calls
registerCapabilities(), which registers every handler from app/capabilities/
at its resolved route). For a no-code server, run
`npx sysmara start` instead: it serves the same routes with the same policies.
Routes follow BOOTSTRAP.md Step 4 (e.g. create_task → POST /tasks,
complete_task → PATCH /tasks/:id/complete).

Verify with: curl http://localhost:3000/health
and curl http://localhost:3000/_sysmara/routes
Authenticate test calls with the X-Actor-Id and X-Actor-Roles headers.
```

## Complete One-Shot Prompt

If you want to do everything in a single prompt:

```
Read BOOTSTRAP.md. You are bootstrapping a new SysMARA project.

Product description:
"[PASTE DESCRIPTION HERE]"

Do the following in order:
1. Run `npx @sysmara/core init` to create the project
2. Analyze the product description and generate all YAML specs:
   - system/entities.yaml
   - system/capabilities.yaml
   - system/policies.yaml
   - system/invariants.yaml
   - system/modules.yaml
   - system/flows.yaml
3. Run `sysmara validate` — fix any errors
4. Run `sysmara build` — verify success
5. Implement capability handlers in app/capabilities/ (scaffolded by the build)
6. Check routes with `sysmara explain capability <name>`; fix any AX701, and declare an `operation` for every capability AX703 lists
7. Write tests in app/tests/
8. Run tests with `npx vitest run`
9. Start the server (`npm run build && npm start`, or `npx sysmara start`) and verify /health responds

Follow BOOTSTRAP.md exactly. Use snake_case everywhere. Entities singular,
modules plural. Do not skip validation.
```

## Example: End-to-End with Task Manager

**Human prompt:**
> Build a SaaS task manager with workspaces, tasks, and user roles

**What the AI produces:**

```
my-task-manager/
├── sysmara.config.yaml
├── system/
│   ├── entities.yaml        # user, workspace, task, workspace_member
│   ├── capabilities.yaml    # 13 capabilities (CRUD + domain)
│   ├── policies.yaml        # workspace_member_policy, task_owner_policy, admin_policy
│   ├── invariants.yaml      # email_unique, task_title_required, workspace_slug_unique
│   ├── modules.yaml         # auth, workspaces, tasks
│   └── flows.yaml           # task_lifecycle flow
├── app/
│   ├── server.ts            # bootstrap: registerCapabilities() serves every handler
│   ├── capabilities/        # 13 capability handlers (scaffolded, then edited)
│   ├── policies/            # policySpec() hooks; the policies come from the YAML
│   ├── tests/               # test files
│   └── generated/           # rewritten by every build (wiring, routes, tests, metadata)
└── .framework/
    ├── system-graph.json
    └── system-map.json
```

**Verification:**

```bash
sysmara validate    # 0 errors
sysmara build       # Success
npx vitest run      # All tests pass
npm run build && npm start   # Server running on :3000 (or: npx sysmara start)
curl localhost:3000/health  # {"status":"ok"}
```

See the full example at [examples/ai-prompts/saas-task-manager/](../examples/ai-prompts/saas-task-manager/).
