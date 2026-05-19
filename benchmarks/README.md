# SysMARA benchmarks

Reproducible empirical evaluation of the SysMARA framework. Every
artefact under this directory is either input material (specs, tasks,
audit rubrics) or output that was produced by running the harness on
the inputs. The contents are designed to be reproducible by any reader
with the same code revision and the same LLM API keys.

## Layout

```
benchmarks/
├── README.md           — this file
├── .env.example        — credential template (copy to .env)
├── suites/
│   ├── ecommerce/      — 2 modules, 8 capabilities, 3 invariants
│   ├── saas-billing/   — 3 modules, 15 capabilities, 8 invariants
│   └── logistics/      — 3 modules, 11 capabilities, 4 invariants
└── results/
    ├── scalability/    — synthetic-graph timing sweeps
    ├── stats/          — `sysmara stats --json` per suite
    └── <runId>/        — multi-model benchmark runs (when present)
```

Each suite directory has:

```
suites/<name>/
├── manifest.yaml       — suite metadata + ordered task list
├── sysmara.config.yaml — points the SysMARA CLI at spec/ and friends
├── spec/               — the SysMARA YAML spec (entities, invariants, ...)
└── tasks/              — one YAML per task: prompt, target capability, audit rubric
```

The per-suite `app/`, `framework/`, and `generated/` directories are
build outputs of `sysmara build` and are gitignored. Run `sysmara
build` inside the suite before invoking the benchmark runner.

## Reproducing the scalability sweep

No API keys required.

```bash
cd core
npm install
npm run build
node dist/cli/index.js benchmark scalability
```

Output lands at `benchmarks/results/scalability/<timestamp>.json` and
the per-row latency numbers are rendered on the website at
`/docs/reference/performance/`.

## Reproducing the developer-tax stats

No API keys required.

```bash
cd core/benchmarks/suites/ecommerce       # or saas-billing / logistics
node /path/to/sysmara/dist/cli/index.js build
node /path/to/sysmara/dist/cli/index.js stats --json \
  > /path/to/sysmara/benchmarks/results/stats/sysmara-stats-ecommerce.json
```

The website page at `/docs/concepts/developer-tax/` renders the
spec-to-TypeScript ratios from these JSON files.

## Reproducing the multi-model three-condition benchmark

Requires API keys.

1. `cp benchmarks/.env.example benchmarks/.env` and fill in:
   - `ANTHROPIC_API_KEY`
   - `OPENAI_API_KEY`
   - `GOOGLE_API_KEY`
2. For each suite, build the scaffolds (so `framework/system-map.json`
   and `app/` exist):
   ```bash
   for s in ecommerce saas-billing logistics; do
     (cd core/benchmarks/suites/$s && node /path/to/sysmara/dist/cli/index.js build)
   done
   ```
3. Run the benchmark:
   ```bash
   for s in ecommerce saas-billing logistics; do
     node dist/cli/index.js benchmark run $s \
       --models anthropic/claude-opus-4-7,openai/gpt-5,gemini/gemini-2.5-pro
   done
   ```

Each run writes a `<runId>/` directory with three subfolders:

- `raw/` — full prompt + response + meta JSON per (task, condition, model)
- `audit/` — checkpoint scoring decisions per cell
- `summary.json` — aggregated violation-rate matrix

The website page at `/research/` auto-renders every `summary.json` it
finds under `results/`.

## Re-auditing an existing run

Audit rubrics live alongside the tasks. To re-score a run after
updating the rubric:

```bash
node dist/cli/index.js benchmark audit <runId>
node dist/cli/index.js benchmark summarize <runId>
```

The captured `raw/*.response.txt` files are the ground truth; the
audit is a pure function of those plus the current task YAMLs.
