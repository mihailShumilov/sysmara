---
name: perf-profile
description: Measure SysMARA core performance on synthetic spec sets of any size (parse, cross-validate, graph build, system map, diagnostics, impact) with median/p95 timings and CPU profiles; compare before/after a change. Use for "performance", "slow", "scale", "optimize", or before/after any perf PR.
---

# Profile SysMARA core

## Generate workloads (deterministic, and they pass `sysmara validate` with zero diagnostics)
```bash
S=$(mktemp -d)   # or the session scratchpad
for n in 100 1000 5000; do node .claude/skills/perf-profile/gen-specs.mjs $n $S/syn$n; done
```
Shape: n capabilities, n/5 entities, n/50 modules (chained `allowedDependencies`), and one policy plus one invariant per entity.

## Time the stages
```bash
npm run build
node .claude/skills/perf-profile/bench.mjs $S/syn1000 7     # median and p95 per stage
```
Current baseline (Apple Silicon, Node 24, 7 runs, median ms; after the Wave D performance pass):

| n caps | nodes | edges | parse | crossValidate | buildGraph | buildMap | diagnostics | impact |
|---|---|---|---|---|---|---|---|---|
| 100 | 462 | 641 | 13.8 | 0.07 | 0.43 | 0.07 | 0.08 | 0.22 |
| 1000 | 4620 | 6419 | 126.6 | 0.55 | 3.9 | 0.54 | 0.66 | 0.80 |
| 5000 | 23100 | 32099 | 617.0 | 2.26 | 24.1 | 2.94 | 3.54 | 3.54 |

Before that pass: parse 26.0 / 255.6 / 1250.8 ms and buildGraph 0.42 / 6.3 / 57.6 ms; the other stages were within noise of the numbers above.

End-to-end `sysmara build` on a fresh copy of the workload (process wall time, median of 5): 103 / 430 / 2064 ms (before: 187 / 911 / 4422 ms). `sysmara --version`: ~24 ms (Node itself takes ~20 ms).

**Takeaways:**
- Parsing still dominates the in-memory stages. Each file is now read and parsed once, so what remains is the `yaml` library itself (about 80% of parse self-time at n=5000, plus about 13% garbage collection); zod is under 3%. A faster YAML parser, or caching parsed specs by file mtime, are the remaining levers.
- In `sysmara build`, file writes and parsing are now about equal. `compileCapabilities` grows faster than linearly (29 ms at n=1000, 464 ms at n=5000) and is the next stage to profile.
- Generated handlers call `orm.repository()` on every request. Its `entities.find` and the query builder's spec lookups are linear in the spec size (about 3 µs per request at n=5000).
- Parameterized routes are still matched by a linear scan within each method (about 23 µs at 5000 routes). Indexing them by first path segment is the next step if route counts grow.

## Profile a stage
```bash
node --cpu-prof --cpu-prof-dir=$S/prof .claude/skills/perf-profile/bench.mjs $S/syn5000 3
# open the .cpuprofile in Chrome DevTools > Performance, or summarise the top self-time functions
```
To profile the end-to-end CLI: `cd $S/syn1000 && node --cpu-prof <ws>/core/dist/cli/index.js build`. This writes `app/` and `.framework/` into the scratch dir only.

## Before/after protocol
1. Record the baseline table at sizes 100, 1000 and 5000.
2. Make the change. `npm run typecheck && npm test` must pass, and the outputs must stay **byte-identical**: diff `.framework/system-graph.json` (ignoring `generatedAt`) and the generated files before and after.
3. Rebuild, then run the bench again and report Δ per stage.
4. If the numbers move the published claims (`/docs/reference/performance`, `benchmark scalability`), tell the **benchmark-researcher** agent.
