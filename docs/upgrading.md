# Upgrading from 0.8 to 0.9

SysMARA 0.9 closes several security gaps and makes a generated app follow its specs after every `sysmara build`. Most of the breaking changes are deliberate tightenings: endpoints that used to be open, or that wrote whatever a client sent, now follow the specs. This guide is grouped by who is affected. Read the sections that apply to you.

- [Everyone: before you start](#everyone-before-you-start)
- [`sysmara start` users](#sysmara-start-users)
- [Generated apps (implement mode)](#generated-apps-implement-mode)
- [HTTP clients](#http-clients)
- [Library consumers](#library-consumers)

The full list of changes is in [CHANGELOG.md](../CHANGELOG.md) under 0.9.0.

## Everyone: before you start

1. Use Node.js **20.19 or later**.
2. Upgrade the package: `npm install @sysmara/core@^0.9.0`.
3. Run `sysmara validate`, then `sysmara doctor`. In 0.9, `sysmara start` refuses to serve specs that have diagnostic errors, so fix every error first. Warnings do not block. The new ones are:
   - **AX703**: a capability matches no verb rule and declares no `operation`. See [custom capabilities](#custom-capabilities-answer-501).
   - **AX704**: an explicit route has several parameters and none of them names the record.
   - **AX505**: an editable file was scaffolded by an older version (generated apps only).

## `sysmara start` users

### Custom capabilities answer 501

A capability whose name matches no verb rule (`process_payment`, `notify_author`, `escalate_request`) is *custom*. In 0.8, `sysmara start` served it as an open read-by-id endpoint that returned the whole row and skipped the policies of the real read capability. In 0.9 it answers `501 NOT_IMPLEMENTED`, and diagnostic AX703 lists it.

Declare what the capability is:

```yaml
capabilities:
  - name: escalate_request
    description: Escalate a request to a higher authority
    module: approvals
    entities: [approval_request]
    input:
      - name: reason
        type: string
        required: true
    output: []
    policies: [reviewer_approve_requests]
    invariants: []
    operation: transition        # served generically: PATCH /approval_requests/:id/escalate
    transition:
      field: status
      to: escalated
  - name: notify_reviewers
    description: Notify the reviewers of the active approval step
    module: approvals
    entities: [approval_request]
    input: []
    output: []
    policies: []
    invariants: []
    operation: custom            # hand-written: implement app/capabilities/notify_reviewers.ts
```

- If it is really a create, read, list, update, delete, transition, associate or dissociate, declare that `operation` and it is served generically again.
- If it needs your own code, declare `operation: custom`, which silences AX703, and implement its handler in a generated app. `sysmara start` keeps answering 501 for it.

### Policies are enforced

`sysmara start` now applies every capability's `policies`. Callers that the policies do not permit get `403 FORBIDDEN`, and endpoints that used to be open may now be closed:

- `resource.*` conditions see the record the capability targets.
- `is_owner` compares against that record only. The `actor.attributes.resourceOwnerId` fallback is gone.
- A deny policy with an operator the runtime does not know now fires. It fails closed.

The actor still comes from the client-supplied `X-Actor-Id` / `X-Actor-Roles` headers, and `sysmara start` prints a warning about this at startup. Use it only in development or behind an authenticating proxy.

### Writes follow the declared inputs

Creates, updates and associates write only the body fields declared in the capability's `input` list that are columns of the entity (for an associate, the link entity):

- Undeclared entity columns are dropped.
- Keys that are neither a column nor a declared input are a `400`.
- Declare every field a client may set, including `id` on create if clients choose ids. Otherwise an id is generated.

Responses contain only the declared `output` fields that are entity columns. List filters accept only declared inputs, and `order_by` only accepts exposed fields.

### Invariants

`sysmara start` does not run invariants, because their validators are application code. Generated apps check them before every write (see below).

## Generated apps (implement mode)

In 0.8, implement mode copied spec data (policies, write plans, defaults and the route table) into **editable** files that `sysmara build` never rewrites. So a later YAML edit did not reach the app, and new capabilities were never registered. In 0.9 all spec data lives in the generated zone, which every build rewrites:

```
app/
├── capabilities/<name>.ts        editable: thin, reads ../generated/wiring
├── policies/<name>.ts            editable: policySpec('<name>') + an enforce hook
├── services/<module>.ts          editable: reads the wiring
├── invariants/<name>.ts          editable: validate<Name>(record)
├── server.ts                     editable: bootstrap only, calls registerCapabilities()
└── generated/                    rewritten by every build
    ├── wiring/capabilities/<name>.ts
    ├── wiring/policies.ts
    ├── wiring/index.ts           capabilities by name + route table
    ├── handlers-index.ts         capability → handler; registerCapabilities(server, orm)
    └── invariants-index.ts       invariant validators by name; checkInvariants()
```

`sysmara build` never overwrites an editable file, so files scaffolded by 0.8 keep working but keep their frozen copies of the specs. Bring them up to date as follows:

1. **Build.** Run `sysmara build`. It writes `app/generated/wiring/**`, `handlers-index.ts` and `invariants-index.ts`, and leaves your files alone.
2. **List what is old.** `sysmara doctor` reports **AX505** for each editable file that has no `// Scaffolded-By: @sysmara/core@…` stamp or that was scaffolded for a layout older than 0.9.0.
3. **`app/server.ts` first.** Move it aside, run `sysmara build` to get the bootstrap-only server, and re-apply your changes (`actorExtractor`, port, middleware). **Until you do this, capabilities added after the upgrade are not served by your app.**
4. **Capability handlers.** For each `app/capabilities/<name>.ts`, move it aside, rebuild, and port your custom logic into the new handler. The new handler reads everything from `wiring` (`wiring.policies`, `wiring.createPlan`, `wiring.outputFields`, …), so later YAML edits take effect on the next build. The new handlers also:
   - check invariants **before** writing. A violation is `422 INVARIANT_VIOLATION` and nothing is stored. Old handlers checked after the write and threw a 500;
   - validate input types, project the response to the declared outputs, and cap `limit` at 1000.
5. **Policies.** Replace the inlined `PolicySpec` literal in `app/policies/<name>.ts` with `policySpec('<name>')` from `../generated/wiring/policies.js`, or regenerate the file. Handlers enforce `wiring.policies` directly. To change who is allowed, edit the YAML, not the TypeScript.
6. **Services.** Regenerate `app/services/<module>.ts` if you rely on their write plans.
7. **Entities and invariants.** They keep the same shape. Regenerate them to add the stamp, or add the stamp line by hand.
8. **Silence AX505.** For a file you have ported by hand, add `// Scaffolded-By: @sysmara/core@0.9.0` under its `// Edit Zone:` line.

If a capability's `operation` changes in the YAML (for example from `create` to `update`), regenerate its handler. The operation determines the handler's shape.

## HTTP clients

### Routes

| Capability | 0.8 | 0.9 |
|---|---|---|
| Status transitions (`publish_`, `approve_`, `ban_`, …) in `sysmara start` | `POST /<name-with-dashes>` | `PATCH /<plural>/:id/<verb>` |
| `unflag_`, `block_`, `unblock_` in the generated server | `POST /<name-with-dashes>` | `PATCH /<plural>/:id/<verb>` |
| `assign_`, `complete_` (both) | `PATCH /<plural>/:id` | `PATCH /<plural>/:id/assign` and `/complete` |
| Associations (`tag_`, `link_`, `invite_`) in `sysmara start` | `POST /<name-with-dashes>` | `POST /<owner plural>/:id/<verb>` |
| Associations whose first entity is a join entity (both) | `POST /<join plural>/:id/<verb>`, e.g. `/post_tags/:id/tag` | `POST /<owner plural>/:id/<verb>`, e.g. `/posts/:id/tag` |
| Dissociations (`untag_`, `unlink_`, `kick_`) | `:id` named the link row | `:id` is the owner; the body `id` names the link row |

`GET /_sysmara/routes` lists every route a server registered. `sysmara explain capability <name>` shows a capability's route and whether it was declared or inferred.

### Responses

| Request | 0.8 | 0.9 |
|---|---|---|
| Missing required input, missing `:id` | 200 with an error body (`sysmara start`) | `400 VALIDATION_ERROR` |
| Unknown record | 200 / 500 | `404 NOT_FOUND` |
| Body key that is neither a column nor a declared input; unknown filter or `order_by` | 500 | `400 VALIDATION_ERROR` (`details: { entity, fields }`) |
| Value of the wrong type (`{}` for a string, `u1` for a UUID) | 500 | `400 VALIDATION_ERROR` (`details.field`) |
| `?limit=` above 1000 | served | `400 VALIDATION_ERROR` (`details: { field: 'limit', max: 1000 }`) |
| NOT NULL / CHECK violation | 500 | `400 VALIDATION_ERROR` (`details.constraint`) |
| UNIQUE / FOREIGN KEY violation | 500 | `409 CONFLICT` |
| Body over 1 MiB | read in full | `413 PAYLOAD_TOO_LARGE` |
| Malformed percent-escape in the URL | crashed the server | `400 BAD_REQUEST` |
| Actor not permitted by the policies | served (`sysmara start`) | `403 FORBIDDEN` |
| Custom capability | read by id (`sysmara start`) | `501 NOT_IMPLEMENTED` |
| Invariant violated (generated apps) | row stored, then 500 | `422 INVARIANT_VIOLATION`, nothing stored |
| Delete / dissociate (generated apps) | `{ success: true }` | `{ success: true, deleted: <id> }` |
| Dissociate of a link row that belongs to another owner | deleted | `404 NOT_FOUND` |

Response bodies contain only the declared outputs. Status transitions set only the transition field and ignore other body fields. `/posts` and `/posts/` are the same route.

## Library consumers

- **zod 4.** The exported schemas (`entitySpecSchema`, `changePlanSchema`, …, and `sysmaraConfigSchema` from `@sysmara/core/spec`) are zod 4 schemas. If you compose them with zod 3, follow the [zod 4 migration guide](https://zod.dev/v4/changelog). Pass `specErrorMap` (`schema.safeParse(value, { error: specErrorMap })`) to get SysMARA's own messages.
- **Exports that moved.** The package root now exports the stable API: everything generated code imports, plus the documented functions. Lower-level helpers moved to subpaths:

  | Import from | Names |
  |---|---|
  | `@sysmara/core/runtime` | `policyConditionsMatch`, `policiesForCapability`, `targetRecordId`, `associationRecordId`, `targetsExistingRecord`, `conditionResourcePaths`, `createCapabilityHandler`, `registerCapabilityRoutes`, `createDefaults`, `defaultForField`, `requiredInputNames`, `parsePaginationParam`, `capabilityWritePlan`, `associationWritePlan`, `outputProjection`, `listQueryPlan`, `requireObjectBody`, `checkFieldValue`, `DEFAULT_LIST_LIMIT`, `DEFAULT_MAX_LIMIT` |
  | `@sysmara/core/model` (new) | `VERB_RULES`, `DEFAULT_TRANSITION_FIELD`, `matchVerbRule`, `pluralizeResource`, `resourceBasePath`, `resolveAssociation`, `resolveIdParam`, `routeParams`, `sqlOperationOf`, `hasTransitionTarget`, `routeKey`, `normalizeRoutePath`, and the planners (`capabilityWritePlan`, `createDefaults`, `outputProjection`, …) |

  ```ts
  // 0.8
  import { capabilityWritePlan, routeKey } from '@sysmara/core';
  // 0.9
  import { capabilityWritePlan } from '@sysmara/core/runtime';
  import { routeKey } from '@sysmara/core/model';
  ```

- **Narrower types.**
  - `ResolvedCapability.origin` is now `{ operation, route, transition }`, each `'spec' | 'inferred'`. In 0.8 it was one string for the whole capability. `explain --json` `semanticsOrigin` has the same shape.
  - `ResolvedCapability` gained `idParam` and `association`.
  - `DatabaseConfig.adapter` and `provider` are typed as `AdapterName` and `DatabaseProvider`.
- **Errors.**
  - `resolveConfig()` throws `ConfigError` for an unreadable or invalid `sysmara.config.yaml`, where it used to fall back to defaults.
  - `SysmaraError` and its subclasses accept `{ cause }`.
- **Planners moved inside the package.** The spec-derived planners now live in `src/model/`. Deep imports of them from `dist/runtime/auto-handlers.js` or `policy-enforcement.js` no longer work. Use the subpaths above.
- **System graph.** Capability nodes carry `operation`, `method`, `path`, `idParam`, `transition`, `association` and `origin` in `metadata`. Node ids and edges are unchanged.
