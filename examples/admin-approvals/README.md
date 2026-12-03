# Admin Approvals System

An internal administration and approvals system built on the SysMARA framework. This example demonstrates how to model a production-grade approval workflow with role-based access control, multi-step reviews, immutable audit logging, and AI-safe edit zones.

## Why This Example Exists

This is not a toy. It exists to demonstrate several critical SysMARA patterns working together in a realistic internal tool:

- **Human-review-only zones** -- audit infrastructure that AI agents cannot modify without security team sign-off
- **Multi-step approval workflows** -- sequential review chains with escalation
- **Policy layering** -- eight allow and deny policies combining (deny wins, any allow grants) to produce nuanced access control
- **Invariant enforcement** -- hard rules that cannot be bypassed regardless of role
- **Immutable audit trails** -- append-only logging enforced at the framework level

## Architecture Summary

The system is organized into four modules that build on each other:

```
  +------------+
  |  identity  |  Users, roles, departments
  +------+-----+
         |
  +------v-----+     +--------+
  |  approvals  |     |  audit |  Immutable action log
  +------+-----+     +----+---+
         |                |
  +------v----------------v---+
  |        resources           |  Protected data, configs, deployments
  +----------------------------+
```

### Module Responsibilities

| Module      | Entities                          | Core Responsibility                          |
|-------------|-----------------------------------|----------------------------------------------|
| `identity`  | `user`                            | User lifecycle, roles, department assignment  |
| `approvals` | `approval_request`, `approval_step` | Request creation, review workflow, escalation |
| `audit`     | `audit_log`                       | Immutable recording of all system actions     |
| `resources` | `protected_resource`              | Gated access to sensitive systems and data    |

## Capabilities

Routes are what `sysmara start` and the generated `app/server.ts` serve, resolved from each name (see the verb → route table in `BOOTSTRAP.md`). Names that match no verb rule are `custom` and are served at `POST /<name-with-dashes>`.

| Capability                 | Module      | Route                                   | Description                                              |
|----------------------------|-------------|-----------------------------------------|----------------------------------------------------------|
| `create_user`              | identity    | `POST /users`                           | Register a new user with default member role             |
| `update_user_role`         | identity    | `PUT /users/:id`                        | Change a user's role (gated by `role_change_flow`)       |
| `deactivate_user`          | identity    | `DELETE /users/:id`                     | Deactivate a user account                                |
| `create_approval_request`  | approvals   | `POST /approval_requests`               | Submit a new approval request                            |
| `get_approval_request`     | approvals   | `GET /approval_requests/:id`            | Retrieve a request with its steps                        |
| `list_approval_requests`   | approvals   | `GET /approval_requests`                | List requests with status/type/assignment filters        |
| `assign_reviewers`         | approvals   | `PATCH /approval_requests/:id/assign`   | Determine reviewers and create the ordered approval steps |
| `approve_step`             | approvals   | `PATCH /approval_steps/:id/approve`     | Approve the current pending step in a workflow           |
| `reject_step`              | approvals   | `PATCH /approval_steps/:id/reject`      | Reject a step (rejects the entire request)               |
| `advance_approval_request` | approvals   | `POST /advance-approval-request`        | Activate the next step or finalize the request           |
| `escalate_request`         | approvals   | `PATCH /approval_requests/:id/escalate`                | Escalate to a higher-authority reviewer                  |
| `notify_reviewers`         | approvals   | `POST /notify-reviewers`                | Notify the reviewers of the active step                  |
| `record_audit_entry`       | audit       | `POST /record-audit-entry`              | Append an immutable audit entry                          |
| `get_audit_log`            | audit       | `GET /audit_logs/:id`                   | Retrieve a single audit entry                            |
| `list_audit_logs`          | audit       | `GET /audit_logs`                       | Search and filter audit entries                          |
| `export_protected_data`    | resources   | `POST /protected_resources/:id/export`  | Export data from a protected resource                    |
| `modify_system_config`     | resources   | `PUT /protected_resources/:id`          | Change a system configuration (requires approval)        |
| `trigger_deployment`       | resources   | `POST /approval_requests/:id/deploy`    | Trigger a deployment (requires 2 reviewers + admin)      |
| `notify_export_ready`      | resources   | `POST /notify-export-ready`             | Send the requester the link to a finished export         |

## Flows

| Flow | Trigger | Steps (action, on failure) |
|---|---|---|
| `approval_workflow` | `create_approval_request` | `create_request` (create_approval_request, abort) → `assign_reviewers` (abort) → `check_auto_escalation` (escalate_request, skip) → `notify_reviewers` (skip) |
| `multi_step_approval` | `approve_step` | `record_approval` (approve_step, abort) → `log_approval` (record_audit_entry, skip) → `finalize_or_continue` (advance_approval_request, abort) |
| `role_change_flow` | `update_user_role` | `create_role_change_request` (create_approval_request) → `await_approval` (get_approval_request) → `apply_role_change` (update_user_role), all abort → `log_role_change` (record_audit_entry, skip) |
| `data_export_flow` | `export_protected_data` | `verify_approval` (get_approval_request) → `export_data` (export_protected_data), both abort → `log_export` (record_audit_entry, skip) → `notify_requester` (notify_export_ready, skip) |

## Key Invariants

These rules are enforced at runtime and cannot be bypassed by any role:

### requester_cannot_approve_own_request
A user who submitted a request cannot serve as reviewer on any step of that request. This prevents conflicts of interest. Enforced on `approve_step` and `reject_step`.

### approval_steps_must_be_sequential
Steps must be completed in their defined order. Step N cannot be decided until steps 1 through N-1 are resolved. This ensures the intended review chain is respected.

### critical_requests_require_escalation
Requests created with `critical` priority are automatically escalated to an admin or super_admin reviewer. No manual intervention is needed -- the system enforces it.

### audit_log_immutable
Audit log entries are append-only. The framework rejects any attempt to update or delete an audit entry at compile time. This produces a tamper-proof record for compliance.

### role_change_requires_approval
Changing a user's role (except by super_admin) must go through the approval workflow. This prevents unauthorized privilege escalation.

### deactivated_users_cannot_act
Deactivated users are blocked from all actions before any business logic runs. This is a system-wide guard.

### restricted_data_requires_two_approvals
Accessing restricted-sensitivity resources requires at least two independent approvals (two-person rule).

### deployment_requires_admin_final_approval
Deployments must have an admin or super_admin as the final approval step. Reviewer approvals alone are insufficient.

## Policy Layering

There are no priorities. `sysmara start` and generated handlers enforce policies with the same runtime:

- **Deny wins**: a listed `deny` policy whose conditions all match forbids the request, even for a `super_admin`.
- **Allows are OR-ed**: otherwise at least one of the capability's `allow` policies must match.
- **Fail-closed**: undefined policies and unknown operators never grant access. A capability without policies is open.

```
ALLOW  super_admin_full_access            actor.role eq super_admin
ALLOW  admin_manage_users                 actor.role eq admin
ALLOW  reviewer_approve_requests          actor.role in [reviewer, admin]
ALLOW  member_request_only                actor.role eq member
ALLOW  audit_log_read_admin_only          actor.role in [admin, super_admin]
DENY   self_service_blocked               resource.requester_id eq actor.id
DENY   restricted_data_requires_approval  resource.sensitivity in [confidential, restricted] AND input.approval_request_id absent
DENY   deployment_requires_two_approvals  resource.approved_step_count in [0, 1]
```

A member calling `approve_step` gets 403 because none of the capability's allow policies (`super_admin_full_access`, `reviewer_approve_requests`) matches a member.

`resource.*` conditions are evaluated against the record a capability targets: the row of its **first** entity, loaded by `:id` before policies run. Related records are not loaded, and a path that resolves to nothing makes a condition false (only `exists: false` holds), so every `resource.*` condition here reads a field of the target row itself:

- `restricted_data_requires_approval`: `export_protected_data` (`POST /protected_resources/:id/export`) and `modify_system_config` load the `protected_resource`, so its `sensitivity` is checked.
- `self_service_blocked`: `approve_step` and `reject_step` load the `approval_step`. The step carries `requester_id`, copied from its approval request when the step is created, so a reviewer cannot decide a step of their own request.
- `deployment_requires_two_approvals`: `trigger_deployment` (`POST /approval_requests/:id/deploy`) loads the deployment request, whose `approved_step_count` is maintained by `approve_step`. Requests with fewer than two approved steps are denied for everyone, `super_admin` included; with two or more, `super_admin_full_access` lets the deployment through.

Diagnostic AX702 warns about `resource.*` conditions that could never see data (relation paths, create/list capabilities, or routes without `:id`); this example has none.

## Human-Review-Only Zones

The `safe-edit-zones.yaml` configuration defines four zone types:

| Zone               | Path                       | Who Can Modify                    |
|--------------------|----------------------------|-----------------------------------|
| `generated`        | `app/generated/**`         | SysMARA compiler only               |
| `editable`         | `app/capabilities/**`      | AI agents and developers freely   |
| `editable`         | `system/**`                | Architect (AI agents can propose) |
| `human-review-only`| `app/protected/audit/**`   | Security team review required     |
| `protected`        | `app/protected/auth/**`    | Security team only -- do not modify |

The `human-review-only` zone for audit infrastructure means that even valid changes require a security team member to review and approve before merge. This is distinct from `protected`, where the code should not be modified at all.

## How to Run

```bash
# From the repository root
cd examples/admin-approvals

# Validate specs, generate the app scaffold and run diagnostics
sysmara build

# Serve every capability with policies enforced (auto-wired handlers)
sysmara start
# => listening on http://0.0.0.0:3001
# Identify the caller with headers, e.g.:
#   curl -H 'X-Actor-Id: u1' -H 'X-Actor-Roles: admin' localhost:3001/approval_requests
```

## How to Extend

### Adding a new approval request type

1. Add the new type value to `approval_request.type` enum in `system/entities.yaml`
2. Add routing logic in `system/flows.yaml` under `approval_workflow` to assign appropriate reviewers
3. Implement the capability that consumes the approved request in `system/capabilities.yaml`
4. Add any type-specific policies in `system/policies.yaml`
5. Run `sysmara build` to update generated code

### Adding a new role

1. Add the role to `user.role` enum in `system/entities.yaml`
2. Create a policy granting the role its capabilities in `system/policies.yaml`
3. Update the glossary in `system/glossary.yaml`
4. Run `sysmara build`

### Adding a new protected resource type

1. Add the type to `protected_resource.type` enum in `system/entities.yaml`
2. Optionally add a new capability for interacting with it in `system/capabilities.yaml`
3. Add reviewer assignment rules in `system/flows.yaml`
4. Run `sysmara build`

## Sample Impact Analysis

When an AI agent proposes a change, the framework evaluates its impact:

```
Proposed change: Add "budget_approval" to approval_request.type enum

Impact analysis:
  entities.yaml      -- approval_request.type enum extended
  capabilities.yaml  -- no existing capability references budget_approval (safe)
  flows.yaml         -- approval_workflow handles unknown types via default rule (safe)
  policies.yaml      -- no policy specifically targets budget_approval (inherits defaults)
  invariants.yaml    -- all invariants apply to any request type (safe)

  Verdict: LOW RISK -- enum extension with no downstream breakage
  Auto-merge: eligible (editable zone, no invariant conflicts)
```

```
Proposed change: Remove audit_log_immutable invariant

Impact analysis:
  invariants.yaml    -- removes critical severity invariant
  entities.yaml      -- audit_log entity references this invariant
  modules.yaml       -- audit module lists this invariant
  policies.yaml      -- no direct reference but audit integrity depends on it

  Verdict: CRITICAL RISK -- removes compliance-critical protection
  Auto-merge: BLOCKED (invariant removal requires human review)
```

## What AI Agents Can Safely Change

- Capability implementations in `app/capabilities/`
- System specifications in `system/` (with architect review)
- Entity field additions (non-breaking)
- New policies (additive)
- New capabilities (additive)
- New flow steps (appended)
- Glossary entries

## What AI Agents CANNOT Change

- **Audit infrastructure** (`app/protected/audit/`) -- `human-review-only` zone owned by the security team. Changes require explicit security team review before merge.
- **Authentication infrastructure** (`app/protected/auth/`) -- `protected` zone. Must not be modified by AI agents under any circumstances.
- **Generated code** (`app/generated/`) -- only the SysMARA compiler writes here.
- **Invariant removal or weakening** -- removing or reducing the severity of an invariant triggers a critical-risk flag and blocks auto-merge.

## What Invariants Protect

| Invariant | Protects Against |
|-----------|-----------------|
| `requester_cannot_approve_own_request` | Conflict of interest, self-authorization |
| `approval_steps_must_be_sequential` | Skipping required review stages |
| `critical_requests_require_escalation` | Critical actions without senior oversight |
| `audit_log_immutable` | Evidence tampering, compliance violations |
| `role_change_requires_approval` | Unauthorized privilege escalation |
| `deactivated_users_cannot_act` | Ghost accounts performing actions |
| `restricted_data_requires_two_approvals` | Single-person access to restricted data |
| `deployment_requires_admin_final_approval` | Production deploys without admin sign-off |
