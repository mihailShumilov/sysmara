# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.9.0] — Unreleased

### Fixed

- **Security: `npm pack` shipped secrets and stray files**: `package.json` had no `files` whitelist and `.npmignore` re-included everything not listed, so the tarball contained `benchmarks/.env` (live API keys), `coverage/`, stale `dist/benchmarks/`, the tracked `.astro/` type stubs, `knip.json` and `tsconfig.test.json`. The package now publishes only `dist/`, `README.md`, `LICENSE`, `BOOTSTRAP.md` and `CHANGELOG.md` (plus `package.json`); `.npmignore` is gone, `.astro/` is untracked and ignored, `npm run build` cleans `dist/` first (`prebuild`), and CI fails if `npm pack --dry-run --json` lists a `.env` file or anything outside that whitelist (`npm run check:pack`)
- **Security: mass assignment in create/update** (BREAKING, see *Changed*): `sysmara start` and generated implement-mode handlers wrote every entity column present in the request body, including owner fields read by `is_owner` policies, so the owner of a post could hand it to someone else with `PUT /posts/:id {"author_id": "u2"}`. Creates and updates now write only the capability's declared `input` fields that are entity columns (never `id` on update); other entity columns are dropped
- **Security: mass assignment in associate** (BREAKING, see *Changed*): associate handlers (`tag_`, `link_`, `invite_`) in `sysmara start` and generated implement-mode apps inserted the raw request body into the link entity, so a client could set any link column, and attach the row to a different owner than the `:id` record the policies were checked against (`POST /posts/p1/tag {"post_id": "p9"}`). They now apply the create rule to the link entity: only declared inputs that are link-entity columns are written, other columns are dropped, unknown keys are 400 `VALIDATION_ERROR` (`details: { entity, fields }`), and the owner foreign key (`<owner>_id`) is set from the route `:id`, never from the body
- **Unknown query/body fields returned 500**: the ORM query builder rejected an unknown `WHERE`, `ORDER BY`, `INSERT` or `UPDATE` field with a plain `Error`, so `GET /<plural>?unknown=x`, `?order_by=nope` and create/update bodies with unknown keys answered 500. They are now 400 `VALIDATION_ERROR` with `details: { entity, fields }`, in `sysmara start` and generated apps
- **MySQL create returned no id**: with the `UUID()` column default, MySQL reports `insertId: 0` and has no `RETURNING`, so the repository fell back to the input and returned a record without its id. `SysmaraRepository.create()` now generates a missing id with `crypto.randomUUID()` when the entity's `id` is a `string`/`uuid` field, on every provider, and every provider returns the stored row
- **Generated code broke on names that are not identifiers**: a dashed field name (`due-date`) or a quote in `transition.to` (`won't_fix`) produced TypeScript that did not compile. Entity/input interfaces, entity validators, transition updates and required-input lists now quote such names (`"due-date"`, `obj["due-date"]`, JSON string literals)
- **Associate accepted any JSON body**: `sysmara start` cast the body of an associate request to an object; a JSON array or primitive reached the database. Both `sysmara start` and generated handlers now answer 400 `VALIDATION_ERROR` (`details: { field: 'body' }`); an absent body still counts as `{}`
- **Generated list handlers validated pagination differently**: they had their own `limit`/`offset` checks with a different message and no `details.field`. They now use the runtime `parsePaginationParam`, so a bad `limit`/`offset` answers the same 400 as `sysmara start`
- **`sysmara build --help` ran a build**: only the first argument was checked for `--help`. `--help`/`-h` anywhere now prints help and exits 0 without running the command, `--version`/`-v` anywhere prints the version, and flags a command does not accept are reported as a warning on stderr (and ignored) instead of being dropped silently. `flow run` also accepts `--input=<json>`
- **`sysmara init --no-implement` was ignored**: `commandInit` accepted the option but never read it, so the next `sysmara build` wrote working handlers. It now writes the TODO stubs for the starter specs into `app/` (a later build never overwrites them), the generated npm `build` / `sysmara:build` scripts run `sysmara build --no-implement`, and the printed next step says so
- **Security: zod memory exhaustion (GHSA-mrhx-c7xc-m3w5, high)**: the only runtime dependency, zod, is upgraded from 3.25 to 4.6.7. Zod 3 validated every element of an oversized collection before checking its size constraint, so a large input could exhaust memory; zod 4.6.6+ rejects it with a single size issue. `npm audit --omit=dev` now reports 0 vulnerabilities. A regression test pins that a 200,000-element array against a `.max(10)` schema fails with one `too_big` issue
- **Generated create handlers accepted missing required inputs**: implement-mode create handlers never checked required inputs, and since create defaults were added they silently stored a default instead (e.g. `email: ""`). They now call the new runtime helper `validateRequiredInputs()`, the same check `sysmara start` uses, and answer 400 `VALIDATION_ERROR` (`Missing required field: <name>`) after policies and before any write. `createDefaults(entity, capability)` no longer defaults a capability's required inputs, so a default can never mask a missing one. Update and transition handlers are unchanged: they apply no defaults, and their required inputs usually include the record id, which the route `:id` supplies. Handlers already in `app/capabilities/` are editable and are not regenerated; add `validateRequiredInputs([...], input)` by hand
- **Builds were not reproducible**: every `sysmara build` rewrote `.framework/*.json` with a new timestamp, and the SysMARA ORM `schema.sql` and migration SQL headers had a `-- Generated at:` line. `generatedAt` in `system-graph.json`, `system-map.json` and `generated-manifest.json`, and `timestamp` in `diagnostics.json`, now come from `SOURCE_DATE_EPOCH` (seconds since the epoch) when it is set; a malformed value is an error. Generated source files no longer contain a timestamp, so their manifest checksums only change when their content does. Two builds with `SOURCE_DATE_EPOCH` set produce byte-identical trees
- **Output order depended on the locale**: the system graph, system map and change plans were sorted with `localeCompare`, so `LANG`/`LC_ALL` or the ICU build could reorder them. They are now sorted by Unicode code point (`compareCodePoints`)
- **`sysmara start` failed on a fresh `init --db sqlite` project**: the config points at `file:./data/dev.db`, nothing created `./data`, and better-sqlite3 refused to open the file ("Cannot open database because the directory does not exist"). The SQLite driver now creates the database file's parent directory before opening it, and `sysmara start` resolves a relative SQLite path against the project root instead of the process working directory
- **Create returned 500 when an optional input was a required entity field**: on a fresh `init`, `POST /users` without `role` (an optional input of `create_user`, but a required `user` field) failed the NOT NULL constraint. A create now applies the default of every required entity field the request omits, whether or not the capability declares it as an input, in both `sysmara start` and implement-mode generated create handlers (which inline the computed defaults)
- **Database constraint violations returned 500**: `SysmaraServer` now maps them, for every driver, to client errors. NOT NULL and CHECK become 400 `VALIDATION_ERROR`; UNIQUE / PRIMARY KEY and FOREIGN KEY become 409 `CONFLICT`. `details.constraint` names the kind and `details.field` the column when the driver reports it; the database message is not echoed. Recognised codes: SQLite extended result codes, PostgreSQL SQLSTATE `23502`/`23514`/`23505`/`23503`, and MySQL `ER_BAD_NULL_ERROR`, `ER_NO_DEFAULT_FOR_FIELD`, `ER_CHECK_CONSTRAINT_VIOLATED`, `ER_DUP_ENTRY`, `ER_NO_REFERENCED_ROW[_2]`, `ER_ROW_IS_REFERENCED[_2]`
- **The in-memory driver ignored foreign keys** while SQLite enforces them, so tests on the in-memory store accepted writes a real database refuses. It now enforces the `FOREIGN KEY` constraints declared in the DDL passed to `exec()` like SQLite does (restrict): inserts and updates must reference an existing row, and a referenced row cannot be deleted or have its key changed. Violations carry the emulated provider's FK error code, so `SysmaraServer` answers 409 `CONFLICT`
- **Generated apps could not start**: the generated `package.json` ran `node app/server.js`, but `sysmara build` emits `app/server.ts`. `npm run build` now runs `sysmara build && tsc -p tsconfig.json`, and `npm start`, `npm run dev` and the generated `Dockerfile` run `dist/app/server.js`. The generated project gets `typescript` and `@types/node` as devDependencies plus `watch` and `typecheck` scripts. The generated tsconfig excludes `app/**/*.test.ts`, so vitest scaffolds do not break the build
- **`neq` / `not_in` matched absent values** (security): a condition on a value that was not there held for `neq`/`not_in`. A deny policy on data that was never loaded therefore fired for everyone; admin-approvals' `deployment_requires_two_approvals` blocked even `super_admin`. A condition whose field, or a referenced value, resolves to nothing (`undefined`/`null`) is now false for every operator except `exists: false`
- **Example policies that could never be evaluated**: saas-billing, admin-approvals, content-publishing and ecommerce-api used relation paths, `resource.*` on create/list capabilities, or custom routes without `:id`. They now read the target row's own fields or `input.*`/`query.*`, and their custom capabilities have `/<plural>/:id/...` routes. admin-approvals adds `approval_step.requester_id` and `approval_request.approved_step_count`, and `super_admin` can deploy a request with two approved steps. `examples-validation` checks that the examples report no AX702 and pins these outcomes
- **Auto-wired and generated handlers disagreed**: `sysmara start` merged extra body fields into status transitions, while generated handlers set only the status. Both now set only the transition field. For dissociate, `sysmara start` deleted the association row whose id was the route `:id`, which is the owning record's id. Both now delete the row named by the body `id`, use `:id` only when the association entity is the target itself, and answer 400 without an id. The `sysmara start` parity tests now compare data effects as well as status codes
- **Association routes lived under the join entity**: `tag_post` with `entities: [post_tag, post, tag]` was routed to `POST /post_tags/:id/tag`, and its rows were written to `post`. Associations now route under the owning entity (`POST /posts/:id/tag`), load that entity for policies, and write the link entity (`post_tag`) in `sysmara start`, generated handlers and services, and `SysmaraORM.capability()`
- **SQL injection via `order_dir`**: the SysMARA ORM query builder interpolated the sort direction into `ORDER BY` unchecked, and it came straight from `?order_dir=` in `sysmara start` and generated list handlers. The direction is now whitelisted (`asc`/`desc`, case-insensitive); anything else raises `ValidationError` (HTTP 400)
- **Pagination parameters**: `limit`/`offset` that are not non-negative integers (e.g. `?limit=abc`, `?offset=-5`) now return HTTP 400 instead of reaching the database as `NaN`, in `sysmara start`, generated list handlers, and `CapabilityQueryBuilder.select()`
- **`build --no-implement` produced an app that did not compile**: the generated `app/server.ts` imports `setOrm` from every capability handler, but TODO stubs did not export it. Stubs now export `setOrm` and keep the injected ORM for later use; implement-mode output is unchanged
- **`--db` help text**: help advertised `--db <pg|mysql|sqlite>` although `init` only understood `postgresql`. Help now shows `postgresql|mysql|sqlite`, and `pg`/`postgres` are accepted as aliases
- **Unknown CLI flag values were silently cast**: unknown `--db` / `--orm` values and invalid `start --port` values now fail with a clear error
- **`sysmara --version` reported 0.8.0**: the CLI now reads its version from the package's `package.json` at runtime
- **Config errors were swallowed**: `resolveConfig()` ignored every error and fell back to defaults. Only a missing (ENOENT) or empty `sysmara.config.yaml` yields defaults now; unreadable files, malformed YAML, non-mapping documents and schema violations throw `ConfigError` naming the file and the offending keys, with the underlying error as `cause`
- **`sysmara start` sent errors with HTTP 200**: missing required input, a missing `id` parameter and unknown records now return 400 `VALIDATION_ERROR`, 400 `BAD_REQUEST` and 404 `NOT_FOUND` respectively
- **Unbounded request bodies**: `SysmaraServer` now caps request bodies (default 1 MiB) and answers 413 `PAYLOAD_TOO_LARGE`, stops reading and closes the connection when the limit is exceeded
- **Unbounded operation log**: the ORM operation log is now a ring buffer that keeps the most recent 1000 entries by default
- **Generated `app/server.ts` failed to typecheck** against `config.database` because `DatabaseConfig.adapter`/`provider` were typed as `string`
- `examples/ai-prompts/blog-platform/sysmara.config.yaml` used nested `paths:`/`server:` keys that were never read; it now uses the supported flat format
- **Generated apps did not compile**: implement-mode handlers for read, update, delete, status-transition and dissociate capabilities cast the typed input with `input as Record<string, unknown>` (TS2352), and association handlers used the second entity's type without importing it (TS2304). A fresh `sysmara init && sysmara build` app now type-checks under the generated tsconfig
- **Generated handlers crashed on requests without a body**: id-based handlers (read, update, delete, status transition, dissociate) read `input.id` from an absent body and threw a `TypeError` (e.g. `PATCH /posts/:id/publish` with no body). They now take the id from the body or the `:id` route parameter and reject a missing id with `ValidationError` (HTTP 400)
- **A freshly initialised project failed `sysmara build` and `sysmara doctor`**: the `init` template's `user_registration` flow had a step whose action, `send_welcome_email`, was not a capability (AX207). The step now runs the template's `get_user` capability
- **Flow step severity disagreed between validation and diagnostics**: `sysmara validate` reported a flow step whose action is not a capability as a warning ("may be a side-effect") while diagnostics reported AX207 as an error. The flow executor runs every step action as a capability, so both now report an error
- **AX501 false positive on every project with a generated zone**: safe-edit-zone globs such as `app/generated/**` were compared literally with manifest paths that are relative to the generated directory. Zone paths are now matched as globs (`**`, `*`, `?`) against manifest paths resolved under `generatedDir`; AX502 compares only exact (non-glob) zone paths
- **`SysmaraServer` leaked signal listeners**: every `start()` added SIGINT/SIGTERM listeners that `stop()` never removed. `stop()` now removes them and restarting does not add duplicates
- **Flow conditions**: `!context.x` threw instead of negating; tokens after a complete expression were silently ignored; an unclosed `(` and an unterminated string literal were accepted. `!` is now prefix negation and malformed conditions throw
- **New projects installed an outdated `@sysmara/core`**: `sysmara init` wrote `"@sysmara/core": "^0.6.0"` into the generated `package.json`; on 0.x a caret range pins the minor, so every new project got 0.6.x. The dependency is now `^<running version>` (read from the package's own `package.json`), falling back to `latest` if the version cannot be determined
- **`validateEditZones` reported every generated file as undeclared**: like the AX501 bug, zone paths (project-root-relative globs such as `app/generated/**`) were looked up literally against manifest paths relative to the generated directory. Manifest paths are now resolved under `generatedDir` and matched as globs; exact zone paths are still compared per file, while glob zones enforce coverage and that files under a protected zone are not editable. Violation paths are now project-root-relative
- **Unknown flow compensation actions were only a warning**: `sysmara validate` reported a step whose `compensation` is not a capability as a warning with no AX code, although `FlowExecutor.validate` rejects it and compensation could never run. It is now an error in cross-validation (`UNRESOLVED_COMPENSATION_REF`) and in diagnostics (new `AX210`), so `sysmara build` fails
- **Generated read handlers returned 500 for missing records**: the scaffolded read handler threw a plain `Error('<Entity> not found')`; it now throws `NotFoundError` (HTTP 404)
- **In-memory ORM driver**: it now honours `ORDER BY` (asc/desc) and `OFFSET`, so pagination and sorting work without a database; SQL it cannot interpret throws a clear error instead of returning wrong results
- **In-memory ORM driver ignored unscoped writes and column lists**: `UPDATE`/`DELETE` without `WHERE` were silently ignored; they now affect every row. `UPDATE`/`DELETE` honour every AND-ed `WHERE` condition and reject conditions or `SET` clauses they cannot interpret. `SELECT "col", ...` returns only the listed columns (missing ones as `null`), and returned rows are copies
- **Repository update/delete on a missing id reported success**: they now throw `NotFoundError` (HTTP 404); the MySQL driver now reports affected rows for INSERT/UPDATE/DELETE
- **Updates with no fields produced invalid SQL**: they are now rejected with `ValidationError` (HTTP 400)
- **MySQL insert and update failed on a real server**: the repository sent PostgreSQL-only `RETURNING *`. The MySQL driver now runs the statement without it and reads the row back (by the provided `id` or `insertId` after an insert, with the statement's `WHERE` after an update, so an update that changes no values still returns the row)
- **MySQL statement handling**: the MySQL driver no longer skips the first statement after a `--` comment; double quotes inside string literals are no longer rewritten to backticks
- **sysmara-orm migrations were not executable**: they now emit provider-specific DDL: real `CREATE TABLE`, typed `ADD COLUMN` (SQLite-safe defaults and unique indexes), and `DROP TABLE … CASCADE` only on PostgreSQL
- **`sysmara db generate`, `db migrate` and `build` always generated PostgreSQL schemas**: they now pass `database.provider` to the adapter, so a SQLite or MySQL project gets DDL for its own database
- Generated sysmara-orm repositories import from `@sysmara/core` instead of a path that does not exist in user projects, and their interfaces use the entity column names
- Prisma schemas include back-relation fields (`prisma validate` passes); relations follow FK optionality; self-relations are named
- Drizzle schemas add `.references()` for `<entity>_id` fields and use `uuid` FK columns on PostgreSQL
- CHECK constraints escape quotes in enum/pattern values and ignore non-numeric bounds
- Prisma and Drizzle schemas emit enums for enum-constrained fields
- **`FlowExecutor.validate` missed unknown compensations**: it only checked a step's `compensation` when that step's own `onFailure` was `compensate`, but a failing step compensates every completed step. Every declared compensation is now validated and listed in `capabilitiesRequired`, consistent with `AX210` / `UNRESOLVED_COMPENSATION_REF`
- **SQLite `UPDATE ... RETURNING *` returned the wrong rows**: the SQLite driver emulated `RETURNING` by re-selecting with only the statement's last parameter, so updates with several `WHERE` parameters, or that changed the column they filter on, returned no rows or the wrong ones. It now uses SQLite's native `RETURNING` (SQLite 3.35+, bundled with every supported `better-sqlite3`). `WITH ... SELECT` and lowercase `returning` queries, which used to throw, now return rows
- **`sysmara start` ignored capability policies** (security): the same specs were authorized differently depending on the launch path: the generated implement-mode server enforced policies, `sysmara start` served every capability to everyone. `sysmara start` handlers now enforce policies and return 403 `FORBIDDEN` (`Policy violation: <name>`), using the same runtime as generated handlers
- **Generated deny policies always forbade**: a scaffolded `deny` policy enforcer returned `false` whether or not its conditions matched, so any capability listing a deny policy was unreachable. Deny policies now block only when their conditions match
- **Generated role checks never matched**: `eq`/`neq` conditions on `actor.role` compared a property that `ActorContext` does not have; `caller.*`, `resource.*` and `input.*` fields were all read from the actor. Conditions now resolve against the actor's role list, attributes and the request (see *Changed*)
- **`ban_`/`unban_`, `lock_`/`unlock_`, `pin_`/`unpin_`, `feature_`/`unfeature_`, `hide_`/`unhide_` handlers only read the record** although the generated server routed them as `PATCH` status transitions; they now set the status (`banned`/`active`, `locked`/`unlocked`, `pinned`/`unpinned`, `featured`/`unfeatured`, `hidden`/`visible`)
- **Every example project failed validation** after flow validation became strict (AX207/AX210, plus an unsupported `format` constraint in `ai-prompts/blog-platform` and an AX304 boundary violation in `admin-approvals`). Flow steps now reference real capabilities; missing notification/side-effect capabilities were added to their modules and policies, and compensations undo the step they belong to. `tests/integration/examples-validation.test.ts` now checks every project under `examples/` (including `examples/ai-prompts/*`) and fails on any error
- **Deny policies on `resource.*` never fired** (security): neither `sysmara start` nor generated handlers loaded the target record before evaluating policies, so `resource.*` conditions never matched. `allow` policies on the resource therefore always forbade (safe), but `deny` policies on the resource never applied (unsafe). Capabilities that act on an existing record (`read`, `update`, `delete`, `transition`, `associate`, `dissociate`, and `custom`, which is handled as a read) now load the record first and evaluate policies with it as `resource`. Order: load → policies (403) → missing id (400) → missing record (404), so actors who are not permitted get 403 whether or not the record exists
- **`is_owner` did not compare against the record**: it now compares the condition `field` (normally `actor.id`) with the owner field named by `value` on the loaded record (`resource.author_id`, or the bare `author_id` as shorthand), and never matches when there is no record or no owner field
- **`headerActorExtractor` was not exported** although documented as part of the root API; the generated `server.ts` carried its own copy. It is now exported from `@sysmara/core`, the generated server imports it, and it uses the first value of repeated headers, treats an empty `X-Actor-Id` as `anonymous` and drops empty role entries
- **Flow validation asked for a compensation on every step with `onFailure: compensate`**: `FlowExecutor.validate()` warned, and `BOOTSTRAP.md` said it was required, although that strategy undoes the steps that completed *before* the failing one and the failing step's own compensation never runs. The warning is gone. A `compensation` is the undo action for its own step and runs when a later step fails with `onFailure: compensate`, whatever its own `onFailure` is
- **Delete responses disagreed**: `sysmara start` answered delete and dissociate with `{ success: true, deleted: <id> }`, but generated implement-mode handlers returned `{ success: true }`. Generated delete and dissociate handlers now return `{ success: true, deleted: <id> }` too. The `sysmara start` parity tests compare these response bodies

### Added

- `associationWritePlan(link, owner, capability)`, `pickAssociationInput(ctx, plan)` and the `AssociationWritePlan` type: the associate counterpart of the mass-assignment guard (declared link-entity inputs only; owner FK from the route `:id`)
- `capabilityWritePlan(entity, capability, 'create' | 'update')`, `pickWritableInput(body, plan)` and the `WritePlan` type: the shared mass-assignment guard of `sysmara start` and generated create/update handlers. `requireObjectBody(body)`: rejects a non-object JSON body with 400 (`details: { field: 'body' }`)
- `tsPropertyKey()` / `tsPropertyAccess()` in `src/shared/naming.ts` for quoting non-identifier names in generated code
- `resolveInvocation()` / `unknownFlags()` in `src/cli/args.ts`; `sysmara help` lists `--help, -h`
- `generatePackageJson()` takes an optional fourth argument `{ implement?: boolean }`; `implement: false` writes `sysmara build --no-implement` build scripts
- `scripts/check-pack.mjs` (`npm run check:pack`): fails when the npm tarball would contain a `.env` file or anything outside the publish whitelist
- `ConflictError` (HTTP 409, code `CONFLICT`), and `constraintKind(err)` / `constraintViolationError(err)`, which classify a driver error as a NOT NULL, CHECK, UNIQUE or FOREIGN KEY violation and map it to `ValidationError` or `ConflictError`. All are exported from the package root
- `createDefaults(entity)`: the defaults a create applies for required entity fields the request omits (shared by `sysmara start` and generated create handlers). `resolveSqliteConnection(connectionString, baseDir)`: resolves a relative SQLite file path against a directory. Both are exported from the package root
- Diagnostic `AX702` (warning) reports policy conditions that can never be evaluated. These are `resource.*` paths on create/list capabilities, on record capabilities without an `:id` route or `id` input, and relation paths (more than one segment after `resource.`). It checks fields, reference values and bare `is_owner` field names
- `resolveAssociation(cap, specs)` returns an association's owning and link entities (`CapabilityAssociation`). `ResolvedCapability.association` carries the same value for associate/dissociate capabilities
- `associationRecordId(ctx, associationIsTarget)`: the association row a dissociate removes, shared by `sysmara start` and generated handlers. `conditionResourcePaths(condition)`: the `resource.*` paths a policy condition reads. Both are exported from the package root
- `ServerOptions.maxBodySize` and `DEFAULT_MAX_BODY_SIZE`; `PayloadTooLargeError` (HTTP 413)
- `ConfigError` (with `filePath` and `issues`) and `databaseConfigSchema`; `sysmaraConfigSchema` now includes the optional `database` section (`adapter`, `provider`, `connectionString`, `outputDir`)
- `normalizeOrderDirection()` and the `OrderDirection` type
- `OperationLog` options (`maxEntries`, `Infinity` for unbounded), `OperationLog.getDroppedCount()`, `DEFAULT_OPERATION_LOG_MAX_ENTRIES`; `SysmaraORM` accepts a third `options` argument (`{ operationLogMaxEntries }`) and exposes `getOperationLogCapacity()`
- `sysmara help` documents `build [--no-implement]`
- `runDiagnostics()` accepts an optional third argument `{ generatedDir }` (exported type `DiagnosticsOptions`) locating generated-manifest paths relative to the project root; `sysmara build` passes the configured directory
- Diagnostic `AX210` (error): a flow step's `compensation` references an undefined capability
- `validateEditZones()` accepts an optional third argument `{ generatedDir }` (exported type `EditZoneValidationOptions`, default `app/generated`); `ZoneViolation` is now exported from the package root
- `generatePackageJson()` accepts an optional `coreVersion` argument; `coreDependencyRange()` builds the `@sysmara/core` range
- `src/shared/path-glob.ts`: the edit-zone glob helpers (`normalizePath`, `joinNormalized`, `globToRegExp`, `matchesGlob`, `isGlob`) moved here so `safety` does not import `diagnostics`; `diagnostics/path-glob` re-exports them
- **Capability semantics module** (`src/model/capability-semantics.ts`, exported from the package root): `resolveCapability(cap, specs)` returns `{ operation, route: { method, path }, transition?: { field, to }, origin }` from one ordered `VERB_RULES` table, plus `matchVerbRule`, `pluralizeResource`, `resourceBasePath`, `sqlOperationOf`, `routeKey`, `hasTransitionTarget`, `CAPABILITY_OPERATIONS`, `DEFAULT_TRANSITION_FIELD`. `sysmara start`, the generated `server.ts`, implement-mode scaffolding and `SysmaraORM.capability()` all use it
- **Explicit capability semantics in specs**: capabilities accept optional `operation` (`create`, `read`, `list`, `update`, `delete`, `transition`, `associate`, `dissociate`, `custom`), `route` (`{ method, path }`) and `transition` (`{ field, to }`). Declared fields win over name inference (`origin: 'spec'`). Schemas `capabilityOperationSchema`, `capabilityRouteSchema`, `capabilityTransitionSchema`; types `CapabilityOperation`, `CapabilityHttpMethod`, `CapabilityRoute`, `CapabilityTransition`
- Cross-validation errors `UNRESOLVED_TRANSITION_FIELD` (transition field is not a field of the primary entity), `INCONSISTENT_CAPABILITY_OPERATION` (a transition on a non-`transition` operation) and `MISSING_TRANSITION_TARGET` (`operation: transition` without a declared or inferable target)
- Diagnostic `AX701` (error, new AX7xx route range): two capabilities resolve to the same HTTP method and path (path parameter names are ignored), or a capability shadows a built-in route (`GET /health`, `GET /_sysmara/routes`)
- `sysmara explain capability` shows the resolved operation, route and transition; `--json` adds `operation`, `route`, `transition` and `semanticsOrigin`
- **Shared policy runtime** (`src/runtime/policy-enforcement.ts`, exported from the root): `enforcePolicies`, `policyPermits`, `policyConditionsMatch`, `policiesForCapability`, `policyContextFor` and the `PolicyEvaluationContext` type
- `src/runtime/auto-handlers.ts` (exported from the root): `createCapabilityHandler`, `defaultForField`, `parsePaginationParam`, `headerActorExtractor`, `registerCapabilityRoutes`; `commandStart()` returns the running `SysmaraServer`
- `HandlerContext.request` (`{ method, path }`), populated by `SysmaraServer`
- `authorizeRecord()` / `authorizeOptionalRecord()` (load the target record, enforce policies with it as `resource`, then 400/404), `targetRecordId()`, `targetsExistingRecord()` and the `AuthorizeRecordOptions` type, exported from the root

### Changed

- **BREAKING — associate writes only declared capability inputs**: `sysmara start` and newly scaffolded implement-mode associate handlers persist only body fields declared in the capability's `input` list that are columns of the link entity (handlers already in `app/capabilities/` are not regenerated). The owner foreign key (e.g. `post_id` for `tag_post`) always comes from the route `:id`; a body value for it is ignored. Declare every link field a client may set (e.g. `tag_id`, and `id` for a client-chosen row id). `SysmaraORM.capability()` and generated service classes are unchanged: they are trusted programmatic paths that write their input as given
- **BREAKING — create/update write only declared capability inputs**: request-body fields that are not declared in the capability's `input` list are no longer persisted by `sysmara start` or newly scaffolded implement-mode handlers (handlers already in `app/capabilities/` are not regenerated). Declare every field a client may set as an input, including a client-chosen `id` on create (otherwise one is generated). Body keys that are neither entity columns nor declared inputs are a 400, and an update with nothing writable is a 400
- **Create ids are generated by the repository**: for `string`/`uuid` ids, `SysmaraRepository.create()` fills a missing `id` with a UUID on every provider (the in-memory driver's `mem_<n>_<ts>` ids and the database column default are no longer used for ORM creates)
- **Unknown CLI flags warn**: a flag a command does not accept prints `Warning: Unknown option --<flag> for "<command>" (ignored)` on stderr. A trailing valueless flag is now recorded instead of dropped
- **BREAKING for consumers using the exported zod schemas or their types directly: zod 3 → 4** (`zod` `^3.24.4` → `^4.6.7`). The schemas exported from `@sysmara/core` and `@sysmara/core/spec` (`entitySpecSchema`, `sysmaraConfigSchema`, `changePlanSchema`, ...) are now zod 4 schemas: mixing them with zod 3 code, or relying on zod 3 classes and types (`ZodEffects`, `ZodSchema` generics, `error.errors`, `errorMap`), needs the [zod 4 migration](https://zod.dev/v4/changelog). Calling `.safeParse()` on them directly now yields zod 4's default messages (`Invalid input: expected string, received undefined` instead of `Required`). SysMARA's own output does not change: `sysmara validate`/`build` diagnostics, `parseSpecFile`/`parseSpecDirectory` and `resolveConfig()`/`ConfigError` keep the exact previous messages and paths via the new exported `specErrorMap`, which consumers can pass as `schema.safeParse(value, { error: specErrorMap })` to get the same wording. Parsing behaviour is unchanged (unknown keys are still stripped; `HandlerContext.body` may still be omitted), except that zod 4 rejects `Infinity` for number fields (now reported as `Number must be finite`) and integers beyond `Number.MAX_SAFE_INTEGER` for `.int()` fields
- **Internal: vitest 3 → 4** (dev only, no behaviour change): `vitest` and `@vitest/coverage-v8` are at 4.1, which drops `tinypool` and clears the critical/high dev advisories; vitest 5 is not used because it requires Node 22.12+ while the package and CI still support Node 20. `vite-node`, which vitest 4 no longer installs, is now an explicit devDependency (used by the locale-independent build test)
- **New root exports**: `prismaAdapter`, `drizzleAdapter` and `typeormAdapter` (next to `sysmaraOrmAdapter`), the change-plan sub-schemas `capabilityChangeSchema`, `affectedItemSchema`, `changePlanSummarySchema` and `riskLevelSchema` (next to `changePlanSchema`), and the `ScaffoldOptions` type taken by `scaffoldSpecs()`
- **Internal: dead-code, cycle, duplication and test type-check gates** (no behaviour change): `knip`, `madge` and `jscpd` run as `npm run quality:deadcode`, `quality:cycles` and `quality:dupes` (duplication threshold 1.5%) in a CI `quality` job and before every publish. Tests are type-checked with `npm run typecheck:tests` (`tsconfig.test.json`) in CI and release. The unused internal `src/shared/index.ts` barrel and the never-referenced `InvariantCheck` interface (neither was reachable from a package export) were removed
- **Internal: stricter TypeScript and CI gates** (no behaviour change): ESLint is at zero errors (non-null assertions replaced with real narrowing in `src/` and tests), `tsconfig.json` enables `noImplicitOverride`, `noImplicitReturns` and `noFallthroughCasesInSwitch`, `npm run lint` fails on any warning, CI now runs lint and build on every push and pull request, and the release workflow runs lint before publishing
- **Generated artifacts are ordered by code point**: names whose locale collation differs from code point order now sort differently. Upper case sorts before lower case (`Zeta` before `alpha`), and `_` sorts after digits and capitals. Expect a one-time reordering diff in `.framework/system-graph.json`, `system-map.json` and change plans for such names; after that the order no longer changes between machines
- **No `-- Generated at:` header in SysMARA ORM SQL**: `schema.sql` and migration scripts no longer record the generation time. Migration file names still carry their timestamp
- **New runtime exports**: `validateRequiredInputs()`, `requiredInputNames()` and the `CapabilityInputs` type. `createDefaults()` takes an optional second argument, the capability, whose required inputs it leaves out
- **Allowed/forbidden dependency overlap is reported once**: a module listing the same dependency in both `allowedDependencies` and `forbiddenDependencies` used to get two errors, AX301 and AX601. It now gets only AX301 (`Module '<m>' lists '<dep>' in both allowedDependencies and forbiddenDependencies`). AX601 is retired and no longer emitted; AX602 (self-reference) is unchanged
- **`SysmaraORM.capability()` agrees with the capability handlers**: a status transition now sets only the transition field and ignores other input fields (it used to merge them into the update), and delete/dissociate return `{ success: true, deleted: <id> }` instead of `{ success: true }`
- **Generated delete/dissociate handlers return `deleted`**: newly scaffolded handlers return `{ success: true, deleted: <id> }`. Handlers already in `app/capabilities/` are editable and are not regenerated, so add `deleted: id` by hand if clients need it
- **ecommerce-api example**: `send_cancellation_notification` no longer declares an `order_id` input. The order comes only from the route `:id` (`POST /orders/:id/cancellation-notification`), so the request body is empty
- **BREAKING — association routes**: `associate`/`dissociate` capabilities whose first entity is a join entity move from `/<join plural>/:id/<verb>` to `/<owner plural>/:id/<verb>`. Examples: `tag_post` with `[post_tag, post, tag]` → `/posts/:id/tag`, and `invite_member` with `[workspace_member, workspace]` → `/workspaces/:id/invite`. blog-platform's `untag_post` now lists `[post_tag, post, tag]` and routes to `/posts/:id/untag`
- **BREAKING — dissociate needs a body `id`** naming the association row, unless the association entity is the target itself. Status transitions in `sysmara start` ignore body fields other than the transitioned one
- **Generated project scripts**: `build` also compiles with `tsc`, and `start`/`dev` run `dist/app/server.js`. Existing projects keep their `package.json`, so update the scripts by hand
- `resolveConfig()` validates the merged configuration with zod and throws `ConfigError` instead of silently using defaults
- `DatabaseConfig.adapter` and `DatabaseConfig.provider` are typed as `AdapterName` and `DatabaseProvider` (both types now live in the core types module and are still re-exported from the database module)
- **Invariants were checked after the write, and only those known at scaffold time**: generated create/update handlers imported each invariant validator by name, ran it on the *stored* row after `repo.create`/`repo.update`, and threw a plain `Error` (HTTP 500) — the invalid row stayed in the database, transitions and associations checked nothing, and an invariant added to a capability later was never checked. Now:
  - the wiring carries the runtime invariants of the record a capability writes (`CapabilityWiring.invariants`: declared, `enforcement: runtime` or `both`, of `entity` — or `linkEntity` for associate — in declaration order);
  - `sysmara build` generates `app/generated/invariants-index.ts`, which registers the validator of every declared invariant by name from the editable `app/invariants/<name>.ts` files and exports `checkInvariants(names, record)`;
  - generated create, update, transition and associate handlers (and module services) call `checkInvariants(wiring.invariants, candidate)` **before** writing — the candidate is the row as it would be stored (for update/transition: the stored record with the changes applied). An error-severity violation throws the new `InvariantViolationError` (HTTP 422 `INVARIANT_VIOLATION`, `details.invariant`); warning-severity violations are returned and do not block. A name without a validator fails closed;
  - so an invariant added to a capability in the specs is enforced after the next `sysmara build`, without regenerating the handler.

  `sysmara start` serves the specs without the app's code, so it **does not evaluate invariants**; generated apps do. `createWiredHandler(wiring, orm, { invariants })` and `registerCapabilityRoutes(server, specs, orm, { invariants })` accept a validator registry for library use. New runtime exports: `checkInvariants`, `InvariantViolationError`, types `InvariantViolation`, `InvariantValidator`, `InvariantRegistry`, `WiredHandlerOptions`; `INVARIANTS_INDEX_PATH` from `@sysmara/core/compiler`. Scaffolded invariant files now escape every spec string (a quote in a description broke the generated code)
- **`sysmara start` did not say it trusts client-supplied actor headers**: it identifies the actor from `X-Actor-Id` / `X-Actor-Roles`, which any client can set. It now prints one warning at startup: use `sysmara start` only in development or behind an authenticating proxy (ADR-011)
- The sysmara-orm migration plan JSON (`<timestamp>_migration.plan.json`) recorded `generatedAt` from the wall clock; it now uses `SOURCE_DATE_EPOCH` when set, like every other artifact timestamp. Migration file names keep the wall clock, so two migrations never collide (ADR-014)
- **A `deny` policy with an unknown operator never fired** (fail open): an operator the runtime does not know made the condition false, which made an `allow` policy fail closed but let a `deny` policy through. Conditions are now evaluated in three-valued logic: a condition with an unknown operator is *not evaluable*; it never makes an `allow` policy match, and a `deny` policy fires unless another of its conditions is definitely false. Applies to `enforcePolicies`, `policyPermits` (and so `sysmara start` and generated handlers and policy hooks)
- **AX404 duplicated AX205**: an invariant on an undefined entity was reported twice, as AX205 (error) and AX404 (warning). `runDiagnostics` now drops the AX404 of an invariant that already has AX205; `checkOrphans` on its own still reports it
- The in-memory driver silently inserted nothing for an `INSERT` without a column list; it now throws `InMemoryDriver cannot interpret SQL: ...`, like every other statement it cannot interpret
- `CapabilityQueryBuilder.select()` and `SysmaraRepository.findMany()` accept lowercase `orderDir` values and throw `ValidationError` for invalid `orderDir`, `limit` or `offset`
- `OperationLog.size()` and `getAll()` reflect only the retained entries (at most `maxEntries`)
- `UNRESOLVED_STEP_ACTION` (cross-validation) is now an error rather than a warning, and is reported even when no capabilities are declared
- Generated id-based capability handlers import `ValidationError` from `@sysmara/core`
- `UNRESOLVED_COMPENSATION_REF` (cross-validation) is now an error rather than a warning, and includes a suggestion
- Generated read handlers import `NotFoundError` from `@sysmara/core`
- `DatabaseAdapter.generateSchema()` and `generateMigration()` accept an optional `provider` (default `postgresql`); sysmara-orm, Prisma and Drizzle generate provider-specific output. Backward compatible
- **BREAKING — `sysmara start` routes now match the generated server**: status-transition capabilities (`publish_`, `archive_`, `approve_`, `reject_`, `submit_`, `moderate_`, `flag_`, `unflag_`, `suspend_`, `activate_`, `close_`, `reopen_`, `cancel_`, `verify_`, `complete_`, `assign_`, `block_`, `unblock_`, `ban_`, `unban_`, `lock_`, `unlock_`, `pin_`, `unpin_`, `feature_`, `unfeature_`, `hide_`, `unhide_`) move from `POST /<name-with-dashes>` to `PATCH /<plural>/:id/<verb>`, and association capabilities (`tag_`, `untag_`, `link_`, `unlink_`, `invite_`, `kick_`) to `POST /<plural>/:id/<verb>`
- **BREAKING — `assign_` and `complete_` routes gain a verb segment** in both `sysmara start` and the generated `server.ts`: `PATCH /<plural>/:id` → `PATCH /<plural>/:id/assign` / `/complete` (the two collided on the same entity). `unflag_`, `block_` and `unblock_` move from the `POST /<name>` fallback to `PATCH /<plural>/:id/<verb>` in the generated server too
- **BREAKING — `sysmara start` enforces capability policies**: previously open endpoints now return 403 for actors the policies do not permit
- **Policy semantics** (shared by `sysmara start` and newly scaffolded implement-mode handlers): a matching `deny` policy forbids; if the capability lists `allow` policies at least one must match (previously generated handlers required *all* listed policies to pass); no policies means open; undefined policies and unknown operators fail closed. Condition fields resolve `actor.*`/`caller.*`/`user.*` against the actor (`id`, `role`/`roles` → role list, other keys → `attributes`), `input.*`, `params.*`, `query.*`, `request.*`, `resource.*` against the request, and `action` to the capability name; string values with those prefixes are references (`value: actor.id`). `has_role` with a list matches any listed role; `exists` with `"false"` requires absence. `resource.*` resolves against the target record, which record-targeting capabilities load before policies are evaluated (see *resource-dependent policies* below)
- Generated implement-mode policy files export the policy spec (`export const <name>Policy: PolicySpec`) and `enforce<Name>(actor, context?)` delegating to `policyPermits`; generated capability handlers call `enforcePolicies([...], ctx.actor, policyContextFor(ctx))` instead of one `if (!enforceX(...)) throw new ForbiddenError(...)` per policy. Existing scaffolded files are never overwritten
- **SysmaraORM operation log classification**: `SysmaraORM.capability()` resolves capabilities through `resolveCapability`. Transitions now perform and log `update` (setting the status), associations `insert` and dissociations `delete` on the association entity (previously all `select`); prefixes require the trailing underscore, so e.g. `addendum_post` is no longer an `insert`
- `submit_*_for_review` resolves to `in_review` only for `submit_` capabilities
- **BREAKING — resource-dependent policies take effect**: `resource.*` conditions see the record a capability targets (see *Fixed*). An `allow` policy on the resource now permits matching actors, and a `deny` policy on the resource now forbids. For `create` and `list` capabilities there is no record: `resource.*` resolves to nothing there, so `allow` conditions on it never match and `deny` conditions on it never fire. `resource` is the primary entity's own record; relation paths such as `resource.workspace.owner_id` are not loaded
- **BREAKING — `is_owner` no longer reads `actor.attributes.resourceOwnerId`**: ownership comes only from the loaded record
- **Generated record handlers** (read, update, delete, status transition, associate, dissociate) call `authorizeRecord(...)` / `authorizeOptionalRecord(...)` instead of `enforcePolicies(...)` followed by their own id lookup. The record id is the `:id` route parameter, then a non-empty body `id`. For associate and dissociate only the route parameter identifies the target, because a body `id` names the association record. Update and delete answer 404 for a missing record. Existing scaffolded files are never overwritten
- `sysmara start` answers a missing record id with 400 `VALIDATION_ERROR` (`Missing required field: id`, previously `BAD_REQUEST`), like generated handlers; update and delete of a missing record return 404 instead of reaching the repository
- `createCapabilityHandler` and `parsePaginationParam` moved from `cli/commands/start` to `runtime/auto-handlers`; `cli/commands/start.ts` is now a thin shell
- **Performance**: measured on synthetic spec sets of 100 / 1000 / 5000 capabilities (`.claude/skills/perf-profile/gen-specs.mjs`; every capability has a unique explicit route, so the workload produces zero diagnostics), against 0.8.3 on the same machine (Apple Silicon, Node 24, median of 7 runs; end-to-end median of 5). Outputs (`system-graph.json`, generated files, diagnostics, CLI output) are byte-identical
  - Spec parsing reads and YAML-parses each spec file once instead of twice: `parseSpecDirectory` 27 → 15 ms at 100 capabilities, 300 → 139 ms at 1000, 1350 → 675 ms at 5000 (−50%)
  - `buildSystemGraph` builds `protects` edges from an invariant → capabilities index instead of an invariants × capabilities scan: 6.4 → 4.0 ms at 1000, 59.9 → 20.6 ms at 5000
  - `compileCapabilities` indexes entities, policies and invariants once per compile instead of once per capability: 425 → 129 ms at 5000 capabilities, although it now also writes the capability wiring (`app/generated/wiring/`); 23 → 25 ms at 1000
  - Wiring, diagnostics and scaffolding are linear in the spec size: `resolveCapability` takes one shared entity index (`indexEntities`) instead of scanning the entity list per association; `runDiagnostics` resolves each capability once for all AX7xx checks; `scaffoldSpecs` builds its name indexes once per run (services used to rebuild a capability map per module); SysMARA ORM repositories reuse the ORM's entity index. Complexity guards in the test suite compare `t(4n) / t(n)` instead of absolute times
  - `compareCodePoints` compares with `<` when neither string contains a surrogate and falls back to the code-point loop otherwise
  - `sysmara build`, `compile` and `scaffold` create each output directory once and write files through a 64-wide concurrency pool. End-to-end `sysmara build` (fresh project, process wall time): 186 → 139 ms at 100 capabilities, 994 → 568 ms at 1000, 4886 → 2127 ms at 5000
  - The SQLite driver caches prepared statements (LRU, 256 per connection, cleared by `exec()` and `disconnect()`): `findById` 3.3 → 1.1 µs, `INSERT ... RETURNING *` 8.9 → 2.8 µs, `UPDATE ... RETURNING *` 9.2 → 2.4 µs
  - `Router` buckets routes per method, resolves static paths through an exact-path map, and sorts parameterized routes lazily instead of on every `add()`. At 5000 routes: static match 32 → 0.08 µs, 404 handling 354 → 94 µs, registration 113 → 4 ms. Matching precedence is unchanged
  - ORM repositories resolve the invariants they log once (cached per capability/entity in `SysmaraORM.repository()`) instead of on every query: `repository()` + `findById` 11.6 → 8.6 µs at 5000 capabilities
  - The CLI imports command modules on demand: `sysmara --version` / `--help` 64 → 24 ms
  - `analyzeImpact` dequeues its BFS with a cursor instead of `Array.shift()`; `generateChangePlan` indexes the graph once per plan instead of once per change: a 1000-change plan takes 40 ms instead of 643 ms at 1000 capabilities, and 52 ms instead of 4.6 s at 5000

## Version history and git tags

Since 2026-03-15 the release workflow runs `npm version patch` on every push to `main` and publishes the result, so a feature commit that set the version to `x.y.z` was published as the next patch. Several sections below are labelled with the version the feature commit carried, not the one that was tagged and published. The first git tag that contains each section's changes:

| Section | Feature commit(s) | First tag |
|---|---|---|
| 0.3.0 (database adapter system) | `ad6b531`, `738a900`, `1302fd7` | v0.4.9 |
| 0.4.0 | `7f70265` | v0.4.9 (the CI bumps 0.4.1–0.4.8 were publish-auth fixes and have no tags) |
| 0.5.0 | `4e7c70b` | v0.4.10 |
| 0.5.1 | `1db964a` | v0.5.2 |
| 0.6.0 | `e724a00` | v0.6.1 |
| 0.6.2 | `5935c64` | v0.6.2 |
| 0.7.0 | `d712bb0` | v0.7.1 |
| — (`sysmara start` fills defaults for required entity fields) | `8d77f82` | v0.7.2 |
| 0.7.2 | `6758068` | v0.7.3 |
| 0.8.1, 0.8.2, 0.8.3 | `b43d084`, `8aaba63`, `9b5e73f` + `d63ec34` | v0.8.1, v0.8.2, v0.8.3 |

0.1.0 and 0.2.0 were never tagged; the first commit already carried 0.2.0.

## [0.8.3] — 2026-05-05

### Added

- **Smarter column-type inference for string fields** in the SysMARA ORM schema generator (SQLite output unchanged):
  - `type: string` fields whose description mentions JSON, JSONB, `Record<…>` or `T[]` become `JSONB` (PostgreSQL) / `JSON` (MySQL)
  - Long-text names (`description`, `content`, `body`, `notes`, `summary`, `bio`, `message`, …) and suffixes (`*_html`, `*_md`, `*_content`, `*_body`, `*_description`, `*_text`, `*_notes`) become `TEXT` instead of `VARCHAR(255)`
  - A `maxLength` constraint sizes the column, e.g. `VARCHAR(320)`
  - `type: date` fields named `*_at` (including `created_at`, `updated_at`, `deleted_at`) become `TIMESTAMPTZ` (PostgreSQL) / `DATETIME(3)` (MySQL)

### Fixed

- **`sysmara db generate` and `sysmara db migrate` now write files**: both commands previously reported "Generated N file(s)" without writing anything outside `--json` mode. Output goes to `database.outputDir` (default `./app/database`), falling back to `generatedDir`; the `--json` payload also includes `outputDir` and the absolute `written` paths

## [0.8.2] — 2026-03-30

### Added

- **Pagination in list handlers**: scaffolded list handlers and `sysmara start` support `?limit=N&offset=N&order_by=field&order_dir=ASC|DESC` query parameters (default: limit 50, offset 0). `SysmaraRepository.findMany()` also accepts pagination options.
- **tsconfig.json generation**: `sysmara init` now generates a `tsconfig.json` configured for ES2022/NodeNext — projects have a proper TypeScript build setup out of the box
- **Status transition and association route inference in generated server**: generated `app/server.ts` now maps status-transition capabilities (publish_, approve_, etc.) to `PATCH /:id/<verb>` and association capabilities (tag_, untag_, etc.) to `POST /:id/<verb>`
- **ORM fails fast when not connected**: `orm.repository()` now throws `"ORM not connected. Call await orm.connect() before creating repositories."` instead of silently returning empty results (findById → null, findMany → [], create → echo). This makes the error obvious when `connect()` is forgotten.
- `@types/pg` added to devDependencies

## [0.8.1] — 2026-03-30

There is no 0.8.0 release tag: the changes previously listed under 0.8.0 shipped in 0.8.1 and 0.8.2.

### Fixed

- **List handlers use `ctx.query` instead of `ctx.body`**: scaffolded list_* capability handlers now read filters from query parameters (GET requests have no body)
- **Policy violations return 403 instead of 500**: scaffolded policy enforcement now throws `ForbiddenError` (HTTP 403) instead of generic `Error` (which was caught as 500 INTERNAL_ERROR)
- **Generated server.ts parses real specs**: the generated `app/server.ts` entry point now calls `parseSpecDirectory()` and passes real specs to the ORM constructor instead of empty arrays
- **CLI version string bumped**: still hard-coded, so `--version` kept reporting 0.8.0 through 0.8.3 (fixed in Unreleased)

### Added

- **Header-based actor extraction**: both `sysmara start` and the generated `app/server.ts` now extract actor identity from `X-Actor-Id` and `X-Actor-Roles` HTTP headers (previously all requests were anonymous)
- **Status transition capability scaffolding**: operations like `publish_post`, `archive_post`, `submit_post_for_review`, `approve_comment`, `reject_comment`, `flag_content` now generate proper status-transition logic (find entity, update status field) instead of falling through to a read-only `findById`
- **Association capability scaffolding**: operations like `tag_post`, `untag_post` now generate proper create/delete logic on the association entity instead of incorrect `findById` calls
- **Expanded operation inference**: `inferOperation()` now recognizes 20+ verb prefixes for status transitions (`publish_`, `archive_`, `approve_`, `reject_`, `submit_`, `moderate_`, `flag_`, etc.) and association operations (`tag_`, `untag_`, `link_`, `unlink_`, `invite_`, `kick_`)

## [0.7.2] — 2026-03-30

### Added

- **File nodes in the system graph**: each capability now generates three `file` nodes (`routes/*.ts`, `tests/*.test.ts`, `metadata/*.json`) in the system graph, matching the formal definition G = (V, E, τ_v, τ_e) from the scholarly article
- **`owns` edges**: module → file edges connect each module to the generated files of its capabilities, enabling precise file-level impact analysis
- **`affectedFiles` in impact analysis**: `ImpactSurface` now includes an `affectedFiles` array listing concrete file paths affected by a change
- Impact terminal formatter now displays the "Affected Files" section

### Fixed

- `generatedArtifacts` in impact analysis no longer produces invalid paths for file-type nodes

## [0.7.0] — 2026-03-19

### Added

- **`sysmara start` command**: auto-wires all capabilities to HTTP routes, connects to the database, applies schema (CREATE TABLE IF NOT EXISTS), and starts the server — zero boilerplate
- **Real database drivers**: SysmaraORM now executes actual SQL queries against real databases
  - PostgreSQL via `pg` (optional peer dependency)
  - MySQL via `mysql2` (optional peer dependency)
  - SQLite via `better-sqlite3` (optional peer dependency)
  - In-memory fallback when no driver is installed (testing/development)
- **ORM `connect()`/`disconnect()`/`applySchema()` methods**: full database lifecycle management
- **Server entry point generation**: `sysmara build` generates `app/server.ts` — a runnable entry point that imports all scaffolded capability handlers and registers them as routes
- **Auto route inference**: capability names are automatically mapped to HTTP methods and paths (e.g., `create_user` → `POST /users`, `get_user` → `GET /users/:id`)

### Changed

- **Config parser** now uses the `yaml` package (previously hand-rolled, fragile) — supports full YAML including nested objects, arrays, and all scalar types
- **SysmaraRepository** now accepts an optional database driver and executes real queries when connected (previously all methods were stubs returning hardcoded values)
- **SysmaraORM.capability()** now routes to actual CRUD operations through the repository (previously returned `{ status: 'pending' }`)

### Fixed

- CLI version string now matches package.json (`0.7.0`)

## [0.6.2] — 2026-03-16

### Added

- **Implement mode** (`--no-implement` flag): scaffold generators now produce working ORM-based implementations by default instead of TODO stubs. Pass `--no-implement` to `sysmara build` or `sysmara init` to get the old stub behavior
  - Capability handlers: CRUD logic via SysmaraORM repository (create/read/update/delete/list inferred from capability name)
  - Policy enforcers: real condition checks from spec conditions (role-based, equality, membership)
  - Invariant validators: field checks inferred from invariant names and rules (uniqueness, not-empty, range)
  - Service classes: ORM-injected constructor with real repository calls per capability
  - Entity validators: type-checked validation with constraint enforcement (enum, min/max, pattern)
- **Package.json generation**: `sysmara init` now creates `package.json` with npm scripts: `build`, `validate`, `dev` (starts DB + builds + watches), `start` (production), `db:start/stop/logs`, and all `sysmara:*` commands
- **README.md generation**: init creates a project-specific README with setup instructions, available commands table, project structure, and configuration details
- 19 new tests for implement-mode generators, package.json, and README generation

## [0.6.0] — 2026-03-16

### Added

- **Database-integrated init** (`sysmara init --db postgresql --orm sysmara-orm`): init command now accepts `--db` and `--orm` flags to configure the database provider and ORM adapter during project creation
- **Docker environment generation**: init creates `docker-compose.yml` (with the selected database service), `Dockerfile` (multi-stage production build), and `.dockerignore`
- **Environment file generation**: init creates `.env.example` (documented template) and `.env.local` (local dev defaults, gitignored)
- **Comprehensive .gitignore**: init generates a complete `.gitignore` with entries for Node.js, SysMARA, environment files, and IDE files
- **Auto schema generation in build**: `sysmara build` now auto-generates the database schema from entity specs when `database` is configured in `sysmara.config.yaml` (step 6 of the build pipeline)
- **CLI flag parsing**: extended `parseFlags` to support `--key=value` and `--key value` patterns for all commands
- Generator module (`src/generators/`) with Docker, env, and gitignore file generators
- 13 new tests for Docker and environment generators
- Updated BOOTSTRAP.md with database init steps, Docker startup, and auto schema generation

## [0.5.1] — 2026-03-16

### Added

- **Scaffold command** (`sysmara scaffold`): generates starter TypeScript implementation files in `app/` from YAML specs:
  - `app/entities/<name>.ts` — typed interface with validation helper
  - `app/capabilities/<name>.ts` — handler with typed input/output, policy/invariant TODOs
  - `app/policies/<name>.ts` — enforce function with condition comments
  - `app/invariants/<name>.ts` — validate function referencing entity type
  - `app/services/<module>.ts` — service class with method stubs per capability
- Scaffold is integrated into `sysmara build` (step 5) — runs automatically, skips existing files
- Standalone `sysmara scaffold` command for running independently
- Shared type utilities (`toPascalCase`, `toCamelCase`, `mapFieldType`) extracted to `src/scaffold/type-utils.ts`
- `scaffoldSpecs()` exported from `@sysmara/core` for programmatic use
- 24 new tests for scaffold generators, scaffolder, and type utilities

### Fixed

- **Compiler path bug:** `compileCapabilities()` was prefixing generated file paths with the absolute `outputDir`, causing double-path-join when CLI commands wrote files — resulting in nested filesystem-root directory structures inside `app/generated/`. Paths are now relative (`routes/foo.ts`, `tests/foo.test.ts`, `metadata/foo.json`).
- Removed unused `outputDir` parameter from `compileCapabilities()` (breaking change for programmatic API users who passed it — the parameter was silently ignored before this fix)

## [0.5.0] — 2026-03-15

### Added

- **AI Bootstrap Guide** (`BOOTSTRAP.md`): standalone protocol for AI agents to turn a human product description into a fully working SysMARA project — step-by-step from init to running server
- **AI Agent Guide** (`docs/ai-agent-guide.md`): human-readable documentation explaining SysMARA from an AI agent's perspective, including "Why this works" philosophy section
- **One-Prompt Workflow** (`docs/one-prompt-workflow.md`): exact step-by-step workflow from human prompt to working project, with copy-paste AI prompts for each step
- **Three one-prompt example projects** in `examples/ai-prompts/`:
  - `saas-task-manager/` — 5 entities, 15 capabilities, 5 policies, 6 invariants, 3 modules, 2 flows
  - `ecommerce-api/` — 6 entities, 16 capabilities, 6 policies, 8 invariants, 4 modules, 2 flows
  - `blog-platform/` — 6 entities, 21 capabilities, 8 policies, 9 invariants, 3 modules, 3 flows
- **"Build from one prompt" section** in README.md

## [0.4.0] — 2026-03-15

### Added

- **Flow Execution Engine:** production-ready flow executor with full lifecycle management
  - Saga compensation — on step failure, compensate completed steps in reverse order
  - Retry with exponential backoff — configurable max retries and base delay
  - Condition evaluation — safe recursive descent parser (no eval) for step conditions
  - Context threading — step outputs flow to subsequent steps automatically
  - AI-readable execution log with structured summaries (success rate, avg duration, recent failures)
  - Flow validation — check all step capabilities exist before execution
- **CLI commands:** `sysmara flow list`, `flow validate`, `flow run`, `flow log`
- **FlowExecutor class:** pluggable capability handler for testing and production use
- **FlowExecutionLog class:** in-memory execution store with summarize() API
- **Condition evaluator:** supports property access, comparison operators, logical AND/OR, null/boolean/string/number literals
- **Comprehensive test suite:** 24 tests covering happy path, abort, skip, compensate, retry, conditions, context threading, validation, and log summarization

## [0.3.0] — 2026-03-14

### Added

- **Database adapter system**: the `DatabaseAdapter` interface and adapter registry (`registerAdapter`, `getAdapter`, `listAdapters`), the `database` section of `sysmara.config.yaml`, and the `sysmara db generate | migrate | status` commands (`ad6b531`)
- **Prisma, Drizzle and TypeORM adapters** generating schemas and repositories from entity specs (`738a900`)
- **SysMARA ORM**: capability-scoped query builder, typed repositories, machine-readable operation log, schema generator and migration engine (`1302fd7`)

## [0.2.0] — 2026-03-14

### Added

- **CLI commands:** add, explain, impact, plan (create/show), doctor, check boundaries
- **Change Plan Protocol:** formal artifact for modeling system changes before code mutation
  - Risk classification (low/medium/high/critical)
  - Impact analysis with affected items
  - Human review flags
  - Markdown, JSON, and terminal renderers
- **Impact analysis UX:** rich terminal output with sections, total impact radius
- **Three example applications:**
  - SaaS Billing (users, workspaces, subscriptions, invoices)
  - Admin Approvals (approval workflows with audit trails)
  - Content Publishing (article lifecycle with moderation)
- **Doctor command:** comprehensive health check across all framework subsystems
- **Explain command:** deep-dive explanations for capabilities, invariants, and modules
- Shared CLI formatting utilities (header, table, section, bullet)
- `--json` flag support across all CLI commands

### Fixed

- YAML parser now handles wrapped format (e.g., `entities:` wrapping an array)
- CLI commands properly destructure `parseSpecDirectory` result

## [0.1.0] — 2026-03-14

### Added

- Core spec system with YAML parsing and Zod validation
- Cross-reference validation engine
- AI System Graph builder with typed nodes and edges
- System Map generator (AI-facing module index)
- Capability Compiler with route handler and test scaffold generation
- Diagnostics engine with 20+ validation checks
- Module boundary enforcement with cycle detection
- Invariant resolution engine (entity-level and capability-level)
- Safe edit zone validation with protected region support
- Impact analysis foundation (graph traversal for change surfaces)
- HTTP runtime with typed handlers, router, and error classes
- CLI with init, build, graph, diagnose, compile, and impact commands
- Comprehensive test suite
