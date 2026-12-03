# SaaS Task Manager -- SysMARA Example

This example demonstrates how a single human prompt produces a complete SysMARA project specification.

## Original Prompt

See [PROMPT.md](./PROMPT.md) for the full copy-pasteable prompt.

## Project Structure

```
saas-task-manager/
  PROMPT.md                  # The original one-line prompt
  sysmara.config.yaml        # Project configuration
  README.md                  # This file
  system/
    entities.yaml            # 5 entities: user, workspace, task, workspace_member, comment
    capabilities.yaml        # 19 capabilities across 3 modules
    policies.yaml            # 5 access-control policies
    invariants.yaml          # 6 data integrity invariants
    modules.yaml             # 3 modules: auth, workspaces, tasks
    flows.yaml               # 2 multi-step flows: task_lifecycle, workspace_onboarding
```

## What Was Generated

From the prompt, SysMARA produced:

- **5 entities** with typed fields, descriptions, and invariant references
- **19 capabilities** with full input/output schemas, policy bindings, and side effects (including the `send_task_notification`, `send_welcome`, `delete_workspace` and `remove_member` flow steps and compensations)
- **5 policies** covering admin access, authentication, workspace membership, and ownership
- **6 invariants** enforcing uniqueness, referential integrity, and required fields
- **3 modules** with explicit dependency boundaries (auth cannot depend on tasks)
- **2 flows** orchestrating multi-step processes with failure handling

## How to Validate

From the `core/` directory:

```bash
# Validate all spec files against SysMARA schemas
npx sysmara validate --specDir ./examples/ai-prompts/saas-task-manager/system

# Or use the config file
npx sysmara validate --config ./examples/ai-prompts/saas-task-manager/sysmara.config.yaml
```

## How to Build

```bash
# Generate application scaffolding from the spec
npx sysmara build --config ./examples/ai-prompts/saas-task-manager/sysmara.config.yaml
```

This produces the `app/` directory with generated types, route handlers, and module scaffolding based on the spec files.

## Key Design Decisions

- **Module boundaries**: The `auth` module is forbidden from depending on `tasks`, enforcing a clean layered architecture.
- **Policy granularity**: Five distinct policies cover the access matrix -- from platform-wide admin access down to per-task ownership checks.
- **Flow compensation**: In the `workspace_onboarding` flow, `create_workspace` declares `delete_workspace` as its compensation. When the next step, `invite_member` (`onFailure: compensate`), fails, the completed workspace creation is rolled back. The failing step's own compensation (`remove_member`) does not run, because it did not complete.
- **Side effects**: Capabilities like `invite_member` and `assign_task` declare their side effects (email notifications) explicitly in the spec.

## Policies at Runtime

Policies are enforced the same way by `sysmara start` and the generated `app/server.ts`: a matching `deny` wins, otherwise at least one listed `allow` must match, and anything undefined fails closed. Callers are identified by the `X-Actor-Id` and `X-Actor-Roles` headers. Ownership policies use `is_owner` against the record the capability targets. That record is loaded by `:id` (or a body `id`) **before** policies are evaluated, so an actor who does not own it gets 403 whether or not it exists.

- `task_owner_policy` (`actor.id is_owner resource.creator_id`) guards `update_task`, `delete_task` and `complete_task`. Only the task's creator gets through, and a missing task is 403 for everyone else.
