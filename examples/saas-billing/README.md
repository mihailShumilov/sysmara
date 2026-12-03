# SaaS Billing Example

A realistic, production-grade SaaS billing backend specification built with the SysMARA framework. This example demonstrates how SysMARA's spec-driven architecture handles multi-tenant billing with workspaces, subscriptions, invoices, and role-based access control.

This is not a toy example. It models the billing infrastructure that real SaaS platforms like Slack, Notion, and Linear use: workspace-scoped subscriptions, plan upgrades/downgrades, invoice lifecycle management, and ownership transfers -- all governed by invariants and policies that an AI agent can reason about safely.

## Architecture

```
+------------------+       +---------------------+       +------------------+
|     users        |       |    workspaces        |       |     billing      |
|                  |       |                      |       |                  |
|  - user          |<------+  - workspace         |<------+  - subscription  |
|                  |       |                      |       |  - invoice       |
|  create_user     |       |  create_workspace    |       |                  |
|  get_user        |       |  get_workspace       |       |  create_sub      |
|                  |       |  transfer_owner      |       |  cancel_sub      |
|                  |       |  list_members         |       |  upgrade_sub     |
|                  |       |  add_member           |       |  downgrade_sub   |
|                  |       |                      |       |  generate_invoice|
|                  |       |                      |       |  void_invoice    |
|                  |       |                      |       |  get_invoice     |
+------------------+       +---------------------+       +------------------+
         ^                           ^
         |                           |
         +------ dependencies -------+
```

Modules have explicit dependency declarations. `billing` depends on both `users` and `workspaces`. `workspaces` depends on `users`. This dependency graph determines build order, impact analysis scope, and what an AI agent needs to understand when making changes.

## Capabilities

Routes are what `sysmara start` and the generated `app/server.ts` serve. They are resolved from each capability's name: names that match no verb rule are `custom` (`POST /<name-with-dashes>`), and `list_workspace_members` / `add_workspace_member` declare an explicit `operation` and `route`.

| Capability | Module | Route | Description | Key Invariants |
|---|---|---|---|---|
| `create_user` | users | `POST /users` | Register a new user account | `email_must_be_unique` |
| `get_user` | users | `GET /users/:id` | Retrieve a user by ID | -- |
| `create_workspace` | workspaces | `POST /workspaces` | Create a new workspace | `workspace_must_have_owner`, `workspace_name_not_empty` |
| `get_workspace` | workspaces | `GET /workspaces/:id` | Retrieve a workspace by ID | -- |
| `delete_workspace` | workspaces | `DELETE /workspaces/:id` | Delete a workspace (compensation for a failed onboarding) | -- |
| `transfer_workspace_owner` | workspaces | `POST /workspaces/:id/transfer-owner` | Transfer workspace ownership | `workspace_must_have_owner` |
| `validate_new_owner` | workspaces | `POST /workspaces/:id/validate-new-owner` | Check the proposed owner exists and is a member | `workspace_must_have_owner` |
| `list_workspace_members` | workspaces | `GET /workspaces/:id/members` | List workspace members | -- |
| `add_workspace_member` | workspaces | `POST /workspaces/:id/members` | Add a user to a workspace | `workspace_must_have_owner` |
| `notify_workspace_welcome` | workspaces | `POST /notify-workspace-welcome` | Welcome notification for a new workspace | -- |
| `notify_ownership_transferred` | workspaces | `POST /notify-ownership-transferred` | Tell a user that ownership moved to or from them | -- |
| `create_subscription` | billing | `POST /subscriptions` | Create a subscription for a workspace | `subscription_must_have_workspace`, `no_duplicate_active_subscription` |
| `cancel_subscription` | billing | `PATCH /subscriptions/:id/cancel` | Cancel an active subscription (status → `cancelled`) | `subscription_must_have_workspace` |
| `upgrade_subscription` | billing | `POST /upgrade-subscription` | Upgrade to a higher-tier plan | `no_duplicate_active_subscription` |
| `downgrade_subscription` | billing | `POST /downgrade-subscription` | Downgrade to a lower-tier plan | `cannot_downgrade_with_unpaid_invoices` |
| `generate_invoice` | billing | `POST /generate-invoice` | Generate an invoice for a billing period | `invoice_amount_must_be_positive`, `invoice_must_have_subscription` |
| `void_invoice` | billing | `PATCH /invoices/:id/void` | Void an existing invoice | `invoice_must_have_subscription` |
| `get_invoice` | billing | `GET /invoices/:id` | Retrieve an invoice by ID | -- |
| `notify_invoice_issued` | billing | `POST /notify-invoice-issued` | Email a newly issued invoice to the workspace owner | `invoice_must_have_subscription` |
| `process_payment` | billing | `POST /process-payment` | Charge the payment method for an issued invoice | `invoice_amount_must_be_positive`, `invoice_must_have_subscription` |

## Modules

| Module | Entities | Capabilities | Dependencies |
|---|---|---|---|
| `users` | user | create_user, get_user | -- |
| `workspaces` | workspace | create_workspace, get_workspace, delete_workspace, transfer_workspace_owner, validate_new_owner, list_workspace_members, add_workspace_member, notify_workspace_welcome, notify_ownership_transferred | users |
| `billing` | subscription, invoice | create_subscription, cancel_subscription, upgrade_subscription, downgrade_subscription, generate_invoice, void_invoice, get_invoice, notify_invoice_issued, process_payment | users, workspaces |

## Key Invariants

**`email_must_be_unique`** -- Prevents duplicate user registrations. Enforced globally across all user records. Any capability that creates or modifies a user email must satisfy this constraint.

**`no_duplicate_active_subscription`** -- Ensures a workspace cannot have two active (or trialing) subscriptions simultaneously. This invariant is scoped per workspace and checks the `status` field. It prevents billing errors from concurrent subscription creation.

**`cannot_downgrade_with_unpaid_invoices`** -- Blocks plan downgrades when the workspace has open or past-due invoices. This protects revenue by ensuring outstanding payments are resolved before reducing a subscription tier.

**`invoice_amount_must_be_positive`** -- Validates that every invoice has a positive amount. Prevents generation of zero-value or negative invoices that would corrupt financial records.

**`workspace_must_have_owner`** -- Referential integrity constraint ensuring every workspace points to a valid user. Prevents orphaned workspaces and ensures there is always an accountable owner for billing.

## Policies

| Policy | Effect | Description |
|---|---|---|
| `admin_full_access` | allow | Actors with the `admin` role can invoke every capability |
| `billing_admin_manage_subscriptions` | allow | Billing admins manage subscriptions and invoices globally |
| `owner_can_transfer_workspace` | allow | Only the workspace owner can transfer ownership (`is_owner` on `resource.owner_id`) |
| `workspace_owner_manage` | allow | Owners manage their own workspace's members and ownership (`is_owner` on `resource.owner_id`) |
| `member_read_only` | allow | Members and billing admins can read users, workspaces, invoices and member lists |

There are no priorities. `sysmara start` and generated handlers enforce policies with the same runtime: a matching `deny` policy forbids the request, otherwise at least one of the capability's `allow` policies must match. A capability without policies is open, and undefined policies or unknown operators fail closed. An `admin` therefore reaches every capability through `admin_full_access`, and a `member` reaches only the read capabilities through `member_read_only`.

**Note on the ownership policies:** `resource.*` conditions are evaluated against the record a capability targets, and that record is loaded before policies run. It is the row of the capability's **first** entity, identified by `:id`, so every workspace capability that checks ownership has a `/workspaces/:id/...` route and compares `caller.id` with the workspace's own `owner_id`. Related records are not loaded, so a path such as `resource.workspace.owner_id` would always be absent (diagnostic AX702 warns about it). That is why owners get no billing access through `workspace_owner_manage`: subscriptions and invoices do not carry the owner's id. Billing is managed by `admin` and `billing_admin`. To give owners billing access, store the owner's id on those entities, or load the workspace in the handler and call `enforcePolicies` with it as `resource`.

## Flows

Flow steps run capabilities. When a step with `onFailure: compensate` fails, the `compensation` of every step that already completed runs in reverse order. The failing step's own compensation does not run, because it did not complete.

**Workspace Onboarding** (`workspace_onboarding`, triggered by `create_workspace`):

| Step | Action | On failure | Compensation |
|---|---|---|---|
| `create_workspace` | `create_workspace` | abort | `delete_workspace` |
| `create_default_subscription` | `create_subscription` | compensate | `cancel_subscription` |
| `send_welcome_notification` | `notify_workspace_welcome` | skip | -- |

If the subscription cannot be created, `delete_workspace` rolls back the workspace. `cancel_subscription` would only run if a later compensating step failed.

**Billing Cycle** (`billing_cycle`, triggered by `generate_invoice`): `generate_invoice` (retried up to 3 times with backoff) → `send_invoice_email` (`notify_invoice_issued`, skipped on failure) → `process_payment` (aborts the flow on failure).

**Ownership Transfer** (`ownership_transfer`, triggered by `transfer_workspace_owner`): `validate_new_owner` → `transfer_ownership` (`transfer_workspace_owner`) → `notify_previous_owner` and `notify_new_owner` (both run `notify_ownership_transferred`; failures are skipped).

## Running the Example

```bash
cd examples/saas-billing
npx sysmara build
```

This will:
1. Parse all specs in `system/`
2. Validate entity references, invariant consistency, and policy coverage
3. Generate route handlers, type definitions, and test scaffolds in `app/generated/`
4. Report any spec violations or orphaned references

## Extending the System

To add a new capability:

1. Define it in `system/capabilities.yaml` with input/output fields, policies, and invariants
2. Add any new invariants to `system/invariants.yaml`
3. Update the relevant module in `system/modules.yaml`
4. Run `npx sysmara build` to regenerate artifacts
5. Implement the capability logic in `app/capabilities/`

To add a new entity:

1. Define it in `system/entities.yaml` with fields and invariants
2. Assign it to a module in `system/modules.yaml`
3. Create capabilities that operate on the entity
4. Run `npx sysmara build`

## Safe Edit Zones

The framework enforces edit zones to prevent accidental modification of generated or protected code:

| Path | Zone | Description |
|---|---|---|
| `app/generated/**` | `generated` | Compiler output -- overwritten on each build. Never edit these files. |
| `app/capabilities/**` | `editable` | Your capability implementations. Safe to edit freely. |
| `app/protected/**` | `protected` | Billing infrastructure. Requires explicit authorization to modify. |
| `system/**` | `editable` | System specifications. Owned by the architect role. |

AI agents are configured to respect these zones. An agent can freely modify files in `editable` zones, will never touch `generated` zones, and will request human approval before modifying `protected` zones.

## Impact Analysis

When you run impact analysis on a capability, SysMARA traces all dependencies to show what would be affected by a change.

Example output for `sysmara impact capability transfer_workspace_owner`:

```
Impact Analysis: transfer_workspace_owner
==========================================

Direct Impact:
  Entity: workspace (owner_id field modified)
  Entity: user (referenced for validation)

Invariants Checked:
  - workspace_must_have_owner (ENFORCED)

Policies Evaluated:
  - owner_can_transfer_workspace (allow)
  - admin_full_access (allow)

Flow Triggered:
  - ownership_transfer
    Step 1: validate_new_owner (validate_new_owner)
    Step 2: transfer_ownership (transfer_workspace_owner)
    Step 3: notify_previous_owner (notify_ownership_transferred)
    Step 4: notify_new_owner (notify_ownership_transferred)

Module Impact:
  - workspaces (direct -- contains the capability)
  - users (indirect -- new owner must be a valid user)
  - billing (indirect -- subscription ownership follows workspace)

Downstream Effects:
  - Subscription billing contact may change
  - Workspace member permissions unchanged
  - Existing invoices unaffected

Risk: LOW
  - No billing invariants affected
  - No data migration required
  - Rollback: re-transfer ownership back to original owner
```

## Change Plans

The `system/change-plans/` directory contains structured plans for system evolution. Each plan documents proposed changes with full traceability:

- What capabilities, entities, and policies are added or modified
- Which invariants are affected and how
- Migration steps and rollout strategy
- Open questions requiring human judgment
- Which generated artifacts need to be refreshed

See `system/change-plans/add-team-billing.yaml` for an example that proposes adding team billing with shared subscriptions. The plan identifies that the `no_duplicate_active_subscription` invariant must be updated to accommodate team subscriptions alongside personal ones -- a decision that requires human review.

## What AI Agents Can Safely Change

Based on the spec, an AI agent operating on this codebase can:

- **Implement capabilities** in `app/capabilities/` -- the spec defines inputs, outputs, and invariants, so the agent knows exactly what the function must do and what constraints it must satisfy.
- **Add new capabilities** by updating `system/capabilities.yaml` and regenerating. The framework validates that all referenced entities, invariants, and policies exist.
- **Modify flows** by updating `system/flows.yaml`. The framework validates step references and input mappings.
- **Generate change plans** to propose structural changes. These plans are always marked as draft and require human review.

An AI agent cannot:

- Modify `app/generated/` -- these files are overwritten on build.
- Modify `app/protected/` without explicit authorization.
- Remove invariants that are referenced by capabilities (referential integrity is enforced).
- Create policies that escalate privileges beyond what the spec allows.

## What Invariants Protect

Invariants serve as the system's safety net. They are enforced at build time (spec validation) and at runtime (capability execution). Key protections:

- **Financial accuracy**: `invoice_amount_must_be_positive` prevents zero or negative invoices from entering the system.
- **Billing consistency**: `no_duplicate_active_subscription` prevents double-billing a workspace.
- **Revenue protection**: `cannot_downgrade_with_unpaid_invoices` ensures payment before plan reduction.
- **Data integrity**: `workspace_must_have_owner` and `invoice_must_have_subscription` enforce referential integrity across entities.
- **Uniqueness**: `email_must_be_unique` prevents duplicate accounts.

These invariants cannot be bypassed by AI agents. Even an admin-level agent must satisfy all invariants before a capability execution succeeds. This makes the billing system safe for automated operations.
