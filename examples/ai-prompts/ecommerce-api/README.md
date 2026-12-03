# E-Commerce API — SysMARA Example

This project was generated from a single AI prompt using SysMARA.

## Original Prompt

See [PROMPT.md](./PROMPT.md) for the full copy-pasteable prompt.

## Project Structure

```
ecommerce-api/
  PROMPT.md                  # The original prompt
  sysmara.config.yaml        # Project configuration
  README.md                  # This file
  system/
    entities.yaml            # 6 entities: product, category, order, order_item, inventory, customer
    capabilities.yaml        # 18 capabilities across 4 modules
    policies.yaml            # 6 access policies (public, buyer, seller, admin, owner-based)
    invariants.yaml          # 8 business rule invariants
    modules.yaml             # 4 modules: catalog, orders, inventory, customers
    flows.yaml               # 2 flows: checkout and order cancellation
```

## Modules

| Module     | Entities              | Description                          |
|------------|-----------------------|--------------------------------------|
| catalog    | product, category     | Product and category management      |
| orders     | order, order_item     | Order lifecycle and payment           |
| inventory  | inventory             | Stock tracking and warehouse mgmt    |
| customers  | customer              | Customer registration and profiles   |

## Validate

```bash
npx sysmara validate
```

## Build

```bash
npx sysmara build
```

## Run

```bash
npx sysmara start
# Server starts on http://localhost:3000 (identify callers with X-Actor-Id / X-Actor-Roles headers)
```

## What SysMARA Generated

From the one-line prompt, SysMARA produced:

- **6 entities** with typed fields, constraints, and cross-referenced invariants
- **18 capabilities** with full input/output schemas, policies, and side effects (including the `send_order_confirmation` and `send_cancellation_notification` flow steps)
- **6 policies** covering public access, role-based access, and ownership checks
- **8 invariants** enforcing business rules at runtime and compile time
- **4 modules** with explicit dependency boundaries (allowed and forbidden)
- **2 flows** modeling the checkout and cancellation processes with compensation logic

## Policies at Runtime

Policies are enforced the same way by `sysmara start` and the generated `app/server.ts`: a matching `deny` wins, otherwise at least one listed `allow` must match, and anything undefined fails closed. Callers are identified by the `X-Actor-Id` and `X-Actor-Roles` headers. Ownership policies use `is_owner` against the record the capability targets. That record is loaded by `:id` (or a body `id`) **before** policies are evaluated, so an actor who does not own it gets 403 whether or not it exists.

- `order_owner_policy` (`actor.id is_owner resource.customer_id`) guards `get_order`, `cancel_order` (`PATCH /orders/:id/cancel`) and `send_cancellation_notification` (custom, `POST /orders/:id/cancellation-notification`; the order is identified only by `:id`, so the request body is empty).
- `customer_owner_policy` (`actor.id is_owner resource.id`) lets customers read only their own profile through `get_customer`.
