---
name: quality-audit
description: Full code-quality pass over SysMARA core — automated scan (typecheck, tests, lint-by-rule, god files, long functions, duplicate functions, type-safety escapes, error-handling and perf smells), expert smell/OOP/pattern review, prioritised backlog, and optional execution via refactorer/lint-doctor/test-engineer. Use for "code quality", "code smells", "tech debt", "clean up", "simplify the codebase".
---

# Code-quality pass

## 1. Scan (automated, read-only, about 30 s)
```bash
bash .claude/skills/quality-audit/quality-scan.sh            # from the core repo root
bash .claude/skills/quality-audit/quality-scan.sh core/src/flow   # scope to a directory
```
Gated tools (devDependencies; CI fails on any finding):
```bash
npm run quality:deadcode   # knip: unused files, exports, dependencies (config: knip.json)
npm run quality:cycles     # madge --circular --extensions ts src
npm run quality:dupes      # jscpd src --threshold 1.5
npm run typecheck:tests    # tsc -p tsconfig.test.json (tests are type-checked too)
```
Ad hoc:
```bash
npx jscpd src --min-lines 8 --reporters console   # list individual copy-paste blocks
npx vitest run --coverage                          # coverage per file
```

## 2. Review (judgement)
Run the **code-quality-auditor** agent with the scan output. It ranks findings by value ÷ risk and names an owner agent for each. Use the `sysmara-patterns` skill as the yardstick for "right patterns" in this codebase.

## 3. Execute (only after the user picks items from the backlog)
| Backlog item type | Agent |
|---|---|
| Missing safety net for the code being changed | **test-engineer** (characterization tests first) |
| Duplication, god file, long function, casts, wrong or missing pattern | **refactorer** |
| Lint debt, new rules, CI gates, knip/jscpd/madge | **lint-doctor** |
| Hot path, O(n²), slow parse | **performance-engineer** (with the `perf-profile` skill) |
| Cross-cutting redesign | **architect** first |

Make one backlog item per commit (`refactor: …`, `perf: …`, `chore(lint): …`, `test: …`). Each commit must be green.

## 4. Close
- Run the scan again and show a before/after diff of the numbers.
- Pure refactors don't need README or CHANGELOG entries. Anything that changes public API, CLI output or generated code is **not** a pure refactor and must follow the `ship-feature` skill.
- Run the **sysmara-reviewer** agent on the result.

## Initial findings (from the first scan; re-verify)
- **Divergent logic between `sysmara start` and generated code**: `inferOperation`, `inferRoute`, `inferTargetStatus` and `headerActorExtractor` are each implemented twice or three times across `cli/commands/start.ts`, `generators/server-entry.ts`, `scaffold/generators-impl.ts` and `sysmara-orm/orm.ts`. This is the highest-risk duplication, because `start` and the generated `app/server.ts` can disagree.
- **Copied naming helpers**: `toPascalCase` (×6) and `toCamelCase` (×5) across the four DB adapters, `server-entry` and `scaffold/type-utils.ts`. `isUnique` and `mapTsType` are copied across adapters too.
- **Two cycle detectors each**: `detectModuleCycles` in `spec/validator.ts` and `boundaries/engine.ts`; `detectCycles` in `safety/zone-validator.ts` and `diagnostics/engine.ts`.
- **Long functions**: `crossValidate` (about 300 lines), `commandInit` (about 290), `buildSystemGraph` (about 230), `main` in `cli/index.ts` (about 210), `generateChangePlan` (about 200).
- **God files**: `diagnostics/engine.ts` (780 lines) and `sysmara-orm/driver.ts` (621 lines, four driver classes).
- **Type escapes**: 14 `as unknown as` in `src/`. ESLint is at 0 errors (Wave F, from 213) and gated in CI, so no `!` remain.
- **Tooling scan (Wave F, via `npx`, before the gates; resolved in Wave F2, now enforced in CI)**: madge found no circular imports in `src/`; jscpd found 20 clones, 225 duplicated lines (1.13%); knip reported 1 unused file (`src/shared/index.ts`), 16 unused exports and 19 unused exported types in internal barrels.
- **Slow dequeue**: `queue.shift()` in the `impact/analyzer.ts` BFS.
- **Unfinished migrations**: TypeORM migration up/down are still TODO (`database/adapters/typeorm.ts:273,277`).
