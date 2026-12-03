# ADR-014: Deterministic Build Artifacts

## Status
Accepted (0.9.0). Extends ADR-004 ("stable JSON with deterministic ordering") to every artifact `sysmara build` writes.

## Context
ADR-004 required deterministic ordering of the system graph, but in practice builds were not reproducible. `.framework/*.json` and ORM SQL headers carried the wall-clock time. Sorting used `localeCompare`, which follows `LANG`/`LC_ALL` and the ICU build, so two machines could order the same specs differently. Agents and CI compare artifacts and manifest checksums to detect drift, and spurious diffs make that useless.

## Decision
- **Same specs give byte-identical output.** This applies to the graph, map, manifest, diagnostics report and every generated source file, the wiring included (ADR-010).
- **Timestamps are isolated.** Generated source files contain no timestamps, so their checksums change only with content. The scaffold stamp (ADR-010) holds a version only. The few metadata timestamps (`generatedAt` in `system-graph.json`, `system-map.json`, `generated-manifest.json`, and `timestamp` in `diagnostics.json`) come from `buildTimestamp()`, which honours `SOURCE_DATE_EPOCH` (integer seconds) and rejects a malformed value. With it set, two builds produce identical trees.
- **Code-point ordering.** Everything sorted for output uses `compareCodePoints` (`src/shared/code-point-order.ts`), which orders by Unicode code point (equal to the byte order of UTF-8), never `localeCompare`. Sequences with semantic order are kept as declared: routes in spec order, policies in declaration order, verb rules in table order.
- **Exception: migration names.** Database migration files (`sysmara-orm`, Prisma, Drizzle, TypeORM adapters) are named with a wall-clock `YYYYMMDDHHMMSS` prefix, and the sysmara-orm migration plan JSON records its own `generatedAt`. Migrations are one-shot, append-only artifacts whose name order is their apply order. They are produced on demand (`sysmara db`), not as part of reproducing a build from specs. Routing their timestamp through `buildTimestamp()` is a possible follow-up, but it must not make two distinct migrations collide.

## Consequences
- Reproducible builds and meaningful manifest checksums. Drift detection works in CI.
- New generators must use `compareCodePoints` and avoid `Date`. Reviewers check this, and a test runs two builds and compares the bytes.
- `SOURCE_DATE_EPOCH` misconfiguration fails the build loudly instead of silently using the wall clock.

## Alternatives considered
- **Drop all timestamps from artifacts.** Cleanest, but it removes a field from `--json` and artifact shapes that consumers read. Rejected in favour of `SOURCE_DATE_EPOCH`.
- **`localeCompare` with a fixed locale (`'en'`).** Still depends on the ICU data version. Rejected.
- **Deterministic migration names (content hash).** Loses chronological ordering, which migration runners rely on. Rejected.
