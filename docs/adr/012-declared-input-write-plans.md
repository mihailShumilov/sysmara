# ADR-012: Declared-Input Write Plans and Response Projection

## Status
Accepted (0.9.0)

## Context
Capabilities declare `input` and `output` fields, but before 0.9.0 the auto-wired and generated handlers wrote whatever entity columns appeared in the request body and returned whole records. The result was mass assignment: `PUT /posts/:id {"author_id": "u2"}` handed a post to another user and defeated `is_owner` policies, and associate could attach rows to an owner the policies never saw. List filters accepted any column, which let a client probe `?password_hash=...`. Wrongly typed values reached the driver and became 500s. The spec declared a contract that the runtime did not enforce.

## Decision
The declared contract is the enforced contract. Plans are computed once from the specs (`src/model/capability-plans.ts`, carried in the wiring per ADR-010) and applied per request by runtime helpers shared by `sysmara start`, generated handlers and services.

- **Only declared inputs are written.** `capabilityWritePlan` makes writable exactly the declared `input` fields that are entity columns, never `id` on update. Other entity columns in the body are dropped.
- **Unknown keys are 400.** Keys that are neither entity columns nor declared inputs fail with `VALIDATION_ERROR` (`details: { entity, fields }`). Declared non-column inputs are allowed, so handlers can read them. When the entity is not in the specs (`known: null`), the repository's own column check applies.
- **Types are validated before writing.** `checkFieldValue` checks each writable value against its column type (string/text/enum, uuid, integer, number, boolean incl. `1`/`0`, date strings, json). A mismatch is 400 `details: { field, expected }`, not a driver error. `null` passes through to NOT NULL constraints.
- **Required inputs.** A missing required input is 400 (`validateRequiredInputs`). `createDefaults` fills required entity columns the request omits, but never a required input.
- **Associations.** The create rule is applied to the link entity, and the owner foreign key comes from the route id (ADR-011).
- **Output projection.** Responses contain only the declared `output` fields that are entity columns (`outputProjection`/`projectOutput`). When no declared output names a column (a wrapper such as `{ name: user, type: user }`), the whole record is returned.
- **List queries.** Filters are restricted to declared inputs that are columns and converted to the column type. `order_by` is restricted to the projected fields (all columns without a projection). `order_dir` is whitelisted. `limit` defaults to 50 and is capped at `DEFAULT_MAX_LIMIT` (1000): larger values are 400, not silently clamped.

### Trusted programmatic paths are exempt
- `SysmaraORM.capability(name, input)` is a trusted server-side API. It enforces no policies, writes `input` as given and does not owner-scope dissociate. It checks only that required inputs are present. Its documentation says never to pass an unvalidated request body to it.
- Scaffolded services apply the write, list-filter and type plans, but enforce no policies and do not project output. They are for in-process callers that have already authorized the request.

Requests from the network go through handlers. Code that already holds authority goes through these paths.

## Consequences
- The spec's `input`/`output` lists become a security boundary. Forgetting to declare an input makes it unwritable, which fails safe and is visible as a dropped field.
- Clients that relied on writing undeclared columns, or on receiving undeclared fields, break. This was a breaking change in 0.9.0 with a CHANGELOG `Changed` entry.
- Behaviour is identical between `sysmara start` and generated apps because both read the same plans.

## Alternatives considered
- **Silently drop unknown keys.** Hides client bugs and typos. Rejected. Only undeclared *columns* are dropped, because they are known but not writable through this capability.
- **Reject undeclared columns with 400.** Stricter, but it breaks clients that send whole records back on update. Dropping them was chosen. Either choice is defensible and this one may be revisited.
- **Full JSON-schema validation of request bodies.** More expressive, but it duplicates the entity type system. Column-type checks cover the failure modes seen in practice.
- **Policy enforcement in `SysmaraORM.capability()`.** It has no actor or request. Rejected. It stays explicitly trusted.
