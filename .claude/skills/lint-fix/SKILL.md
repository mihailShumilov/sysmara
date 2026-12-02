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
- `core/.github/workflows/ci.yml`: add `- run: npm run lint` and `- run: npm run build` after typecheck.
- Rules to consider next, one at a time, each going to zero before it's enforced:
  - `@typescript-eslint/switch-exhaustiveness-check` and `no-floating-promises` (these need `parserOptions: { projectService: true }`)
  - `consistent-type-imports`
  - `max-lines-per-function` as `warn`, threshold 80
- **website**: `npm i -D @astrojs/check typescript` so `npm run check` works. Then add `npm run check` and `node ../.claude/skills/site-audit/check-links.mjs dist` to CI. Because CI runs inside the website repo, copy the link checker into `website/scripts/` first.

## Never
- Never weaken or turn off a rule to reduce the count, and never use file-level `eslint-disable`. A line-level disable must say why.
- Never mix lint fixes with behaviour changes in one commit.
