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
Initial baseline from when this skill was written (Apple Silicon, Node 20+, 5 runs):

| n caps | nodes | parse | crossValidate | buildGraph | diagnostics | impact |
|---|---|---|---|---|---|---|
| 100 | 462 | 27 ms | 0.08 ms | 0.4 ms | 0.08 ms | 0.2 ms |
| 1000 | 4620 | 292 ms | 0.85 ms | 9.2 ms | 0.9 ms | 0.7 ms |

**Takeaway:** parsing the YAML dominates (about 30× the rest combined). Look at `spec/parser.ts` first: `loadSpecItems` and zod parsing per item. Measure whether the time goes to YAML parsing, to zod validation, or to repeated filesystem reads. `buildGraph` grows faster than linearly (×22 for ×10 input), so check it for array scans by node ID.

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
