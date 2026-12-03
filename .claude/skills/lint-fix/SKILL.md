---
name: lint-fix
description: Bring SysMARA core ESLint to zero safely and keep it there — measure by rule, autofix, fix unused vars and non-null assertions with real narrowing, then gate lint+build in CI; also enable website `astro check`. Use for "fix lint", "linters", "eslint errors", "add quality gates to CI".
---

# Lint to zero

Owner agent: **lint-doctor**.

## Measure
```bash
npx eslint src tests -f json | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const m={};for(const f of JSON.parse(d))for(const x of f.messages)m[x.ruleId]=(m[x.ruleId]||0)+1;console.log(m)})'
```
The baseline when this skill was written was 266 errors: 239 `no-non-null-assertion`, 25 `no-unused-vars` and 2 `prefer-const`. 43 of them are in `src/`.

**Status (Wave F): 0 errors, gated.** From 213 (188 `no-non-null-assertion`, 24 `no-unused-vars`, 1 `prefer-const`). `npm run lint` uses `--max-warnings 0` and runs in `ci.yml` and `release.yml`, together with `npm run build`. Keep it at zero: new code must not add `!`.

Test helpers live in `tests/helpers/assert.ts`: `must(x, what?)` returns `x` or throws, and `omit(obj, key)` replaces `const { key: _, ...rest } = obj`. Inside an `expect(...)` whose matcher compares against a concrete value (`toBe('x')`, `toContain('x')`, `toHaveLength(n)`), `x?.prop` is enough, because `undefined` fails the matcher. Use `must()` when the value is passed on, iterated, mutated, or compared with another value that could also be `undefined`.

## Batches (commit each one separately, and keep tests green after each)
1. Run `npx eslint --fix src tests`, then `npm run typecheck && npm test`. Commit as `chore(lint): autofix`.
2. **Unused variables.** Delete them, or prefix intentionally unused parameters with `_`. Commit as `chore(lint): remove unused vars`.
3. **`!` in `src/`.** Start with `sysmara-orm/driver.ts`, `flow/condition-evaluator.ts` and `flow/executor.ts`. Replace each one with real narrowing:
   ```ts
   // before
   const row = rows[0]!;
   // after
   const row = rows[0];
   if (!row) throw new SysmaraError('Expected at least one row from INSERT … RETURNING');
   ```
   Or add a shared helper in `src/utils/assert.ts`: `export function assertDefined<T>(v: T | undefined | null, msg: string): asserts v is T`. Each `!` is a possible crash, so read the context. If the value really can be missing, handle it.
4. **`!` in `tests/`.** Use `expect(x).toBeDefined()` and then `x?.…`, or a test helper `must(x)`. Don't disable the rule for tests without the user's approval.

## Gate it (once it's at zero; config changes go in their own commit)
- Done: `core/.github/workflows/ci.yml` runs `npm run lint` after typecheck and `npm run build` after tests; `release.yml` runs lint before test/build/publish.
- Done: `tsconfig.json` has `noImplicitOverride`, `noImplicitReturns` and `noFallthroughCasesInSwitch`.
- Done: `knip`, `madge` and `jscpd` are devDependencies with `quality:deadcode`, `quality:cycles` and `quality:dupes` scripts (`npm run quality` runs all three). CI has a `quality` job and `release.yml` runs the same steps before publish.
  - `knip.json`: entries are the subpath barrels (`src/{runtime,spec,graph,compiler,diagnostics}/index.ts`) and `tests/**/*.test.ts`; knip adds `src/index.ts` and `src/cli/index.ts` itself from `main`/`bin`. `project` is `src/**` and `tests/**`, so `examples/` and `benchmarks/` are out of scope. `ignoreDependencies: [pg, mysql2]` (optional peers loaded by dynamic import). `ignoreExportsUsedInFile: true`.
  - New knip findings: never delete documented API to silence them. Export intended API from `src/index.ts`, drop internal-barrel re-exports nobody consumes, or delete code that is unreachable from every package export.
  - jscpd threshold 1.5% (measured 0.95% after Wave F2). madge must report no cycles.
- Done: `tsconfig.test.json` (extends `tsconfig.json`, includes `src` and `tests`, vitest globals types, `noEmit`) and the `typecheck:tests` script run in CI and release. Fix test type errors with correct fixtures, not casts.
- Rules to consider next, one at a time, each going to zero before it's enforced:
  - `@typescript-eslint/switch-exhaustiveness-check` and `no-floating-promises` (these need `parserOptions: { projectService: true }`)
  - `consistent-type-imports`
  - `max-lines-per-function` as `warn`, threshold 80
- **website**: `npm i -D @astrojs/check typescript` so `npm run check` works. Then add `npm run check` and `node ../.claude/skills/site-audit/check-links.mjs dist` to CI. Because CI runs inside the website repo, copy the link checker into `website/scripts/` first.

## Never
- Never weaken or turn off a rule to reduce the count, and never use file-level `eslint-disable`. A line-level disable must say why.
- Never mix lint fixes with behaviour changes in one commit.
