---
name: perf-profile
description: Measure SysMARA core performance on synthetic spec sets of any size (parse, cross-validate, graph build, system map, diagnostics, impact) with median/p95 timings and CPU profiles; compare before/after a change. Use for "performance", "slow", "scale", "optimize", or before/after any perf PR.
---

# Profile SysMARA core

## Generate workloads (deterministic, and they pass `sysmara validate` and `runDiagnostics` with zero diagnostics)
```bash
S=$(mktemp -d)   # or the session scratchpad
for n in 100 1000 5000; do node .claude/skills/perf-profile/gen-specs.mjs $n $S/syn$n; done
```
Shape: n capabilities (create/get/update/delete/list), n/5 entities, n/50 modules (chained `allowedDependencies`), and one policy plus one invariant per entity. Every capability declares a unique explicit route (`/c/<name>`, plus `/:id` for record operations), so there are no AX701 route collisions. (Before 0.9.0 the generator gave five capabilities the same inferred route, so the workload carried 80% AX701 errors.)

## Time the stages
```bash
npm run build
node .claude/skills/perf-profile/bench.mjs $S/syn1000 7     # median and p95 per stage
```
Current baseline (Apple Silicon, Node 24, 7 runs, median ms; 0.9.0 after the linear wiring/diagnostics/compile pass):

| n caps | nodes | edges | parse | crossValidate | buildGraph | buildMap | diagnostics | impact | compile |
|---|---|---|---|---|---|---|---|---|---|
| 100 | 462 | 641 | 14.9 | 0.07 | 0.42 | 0.07 | 0.21 | 0.19 | 2.8 |
| 1000 | 4620 | 6419 | 138.5 | 0.62 | 3.96 | 0.57 | 1.41 | 0.69 | 25.0 |
| 5000 | 23100 | 32099 | 674.6 | 2.94 | 20.6 | 2.87 | 6.80 | 3.11 | 128.9 |

`compile` is `compileCapabilities` (time it with a small script; `bench.mjs` does not include it). 0.8.3 on the same workload: parse 27.1 / 300.5 / 1350.0 ms, buildGraph 0.46 / 6.44 / 59.9 ms, compile 0.9 / 23.4 / 425.0 ms (0.9.0 also generates the capability wiring, hence the slower n=100), diagnostics 0.09 / 0.61 / 3.45 ms (0.9.0 adds the AX7xx route, policy-evaluability and custom-capability checks).

End-to-end `sysmara build` on a fresh copy of the workload (process wall time, median of 5): 139 / 568 / 2127 ms (0.8.3: 186 / 994 / 4886 ms). End-to-end timings on a busy laptop vary by ±30%; compare runs taken back to back. `sysmara --version`: ~24 ms (Node itself takes ~20 ms).

**Takeaways:**
- Parsing still dominates the in-memory stages. Each file is read and parsed once, so what remains is the `yaml` library itself (about 80% of parse self-time at n=5000, plus about 13% garbage collection); zod is under 3%. A faster YAML parser, or caching parsed specs by file mtime, are the remaining levers.
- In `sysmara build`, file writes (about 4 files per capability: route types, metadata, test scaffold, wiring) and parsing are now the main costs. Wiring, diagnostics, compile and scaffold are linear; `tests/model/complexity.test.ts` guards that with `t(4n) / t(n) < 8`.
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
