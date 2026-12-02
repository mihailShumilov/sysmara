---
name: write-tests
description: How to write good vitest tests for SysMARA core — file placement, fixture factories, temp-dir FS tests, CLI handler tests, generator snapshot/characterization tests, DB tests with sqlite/in-memory drivers, regression tests for bugs, and coverage measurement. Use when adding tests, fixing a bug (test first), or before refactoring.
---

# Testing SysMARA core

Run tests with `npm test` (about 2 s, 403 tests at the time of writing). Use `npx vitest run tests/<dir>` to run one area, and `npx vitest run --coverage` for v8 coverage (`src/cli` is excluded from coverage).

## Placement and imports
`src/<dir>/<file>.ts` is tested by `tests/<dir>/<file>.test.ts`. Cross-module and CLI flows go in `tests/integration/`. Imports use the `.js` extension: `import { buildSystemGraph } from '../../src/graph/builder.js';`

## Patterns

**Spec fixtures.** Keep them inline and minimal:
```ts
function makeSpecs(o: Partial<SystemSpecs> = {}): SystemSpecs {
  return { entities: [], capabilities: [], policies: [], invariants: [], modules: [], flows: [], safeEditZones: [], glossary: [], ...o };
}
```
For realistic inputs, parse an example project with `parseSpecDirectory('examples/saas-billing/system')`.

**Filesystem.**
```ts
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'sysmara-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
```

**CLI handlers.** Call them directly. Don't spawn the binary.
```ts
const log = vi.spyOn(console, 'log').mockImplementation(() => {});
await commandValidate(dir, config, true);
const out = JSON.parse(log.mock.calls.map(c => c.join(' ')).join('\n'));
```

**Generators and templates (characterization).** Assert on the key emitted lines or the structure, or use `toMatchInlineSnapshot()` for small outputs. Generated code is a contract with users' repos, so pin it before refactoring.

**Database.** Use the in-memory or sqlite drivers (`better-sqlite3` is a devDependency). Never require a running Postgres or MySQL in unit tests. Gate those behind `describe.skipIf(!process.env.PG_URL)`.

**Diagnostics.** For each code, write one fixture that triggers it and one near-miss that doesn't. Assert the code and severity, not the whole message.

**Graph and impact.** Assert on node IDs (`entity:user`) and edge types. Build a minimal graph for each scenario.

**Flows.** Use `FlowExecutor` with stub actions to cover retry counts, compensation order, skip, abort and condition errors.

## Bug fix protocol
1. Write a failing test that reproduces the report. Name it after the behaviour, not the ticket.
2. Run it and watch it fail for the right reason.
3. Fix the bug, run the whole suite, and keep the test.

## Quality bar
- One behaviour per test, with descriptive names, and no inter-test dependence or ordering.
- No `!` (lint), no real network calls, no timing assertions under 1 s, and no writing inside the repo.
- For a new module, cover the happy path, each error branch and each exported function.
