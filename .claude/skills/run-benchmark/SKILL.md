---
name: run-benchmark
description: Run, validate, and publish SysMARA's empirical benchmarks — the 3-condition multi-model LLM experiment, rubric re-audit, stats (developer tax), scalability sweep — and feed results to the /research page and blog. Use when asked to run benchmarks, reproduce paper numbers, or update research results.
---

# Run SysMARA benchmarks

Owner: the **benchmark-researcher** agent. The full context is in `CONTINUATION.md` (workspace root).

## Preconditions
- The harness lives on branch `feature/empirical-validation-and-benchmarks` (core `5ebdac5`, website `45d8730`). Check with `git -C core log --oneline -1 origin/feature/empirical-validation-and-benchmarks`. If the current branch doesn't have `core/src/benchmarks/`, either work on that branch or merge it first; ask the user which.
- Build it: `npm install && npm run build`.

## Free (no API calls)
```bash
node dist/cli/index.js benchmark list
node dist/cli/index.js stats --json                         # developer-tax metrics
node dist/cli/index.js benchmark scalability                # 10 → 5000 caps sweep
node dist/cli/index.js benchmark run ecommerce --dry-run    # verify the pipeline (check the exact flag with --help)
```

## Paid run (requires explicit user approval and an up-front cost estimate)
1. Keys go in `core/benchmarks/.env` (copy `.env.example`). This file is gitignored. Never echo its contents.
2. Build the scaffolds for each suite: `(cd benchmarks/suites/$s && node ../../../dist/cli/index.js build)` for `ecommerce`, `saas-billing` and `logistics`.
3. Run: `node dist/cli/index.js benchmark run <suite> --models <provider/model,...>`. 30 tasks × 3 conditions × N models gives about 270 calls for 3 models. Confirm the current model IDs with the user; don't reuse old IDs blindly.
4. **Validate the rubric.** Spot-check at least 5 responses per suite where a correct implementation should pass. If a correct one fails, adjust the regex in `benchmarks/suites/<s>/tasks/T*.yaml`, then:
   ```bash
   node dist/cli/index.js benchmark audit <runId> && node dist/cli/index.js benchmark summarize <runId>
   ```
   Record every rubric change (task, old regex, new regex, reason) in the run's notes. These must be disclosed.
5. Commit the results: `git add benchmarks/results/<runId>` → `test: real multi-model 3-condition benchmark results`.

## Publish
- `website/src/pages/research/index.astro` renders every `core/benchmarks/results/*/summary.json` at build time. Rebuild the site.
- Write the post "The three-condition experiment: isolating the graph from the scaffold" with the `blog-post` skill. It must include n, models, conditions, CIs, limitations and rubric changes.
- If the numbers change claims on `/docs/reference/performance` or `/docs/concepts/developer-tax`, update those pages.
