/**
 * @module cli/commands/benchmark
 *
 * `sysmara benchmark` CLI surface. Subcommands:
 *
 *   sysmara benchmark list                            — list available suites
 *   sysmara benchmark run <suite> [opts]              — run a suite, write artifacts
 *   sysmara benchmark audit <results-dir>             — re-audit captured outputs
 *   sysmara benchmark summarize <results-dir>         — recompute summary.json
 *
 * Options for `run`:
 *   --models <list>         Comma-separated model ids of the form provider/id
 *                           e.g. anthropic/claude-opus-4-7,openai/gpt-5-mini
 *   --conditions <list>     Comma-separated subset of PROMPT_ONLY,GRAPH_ONLY,
 *                           GRAPH_AND_SCAFFOLD (defaults to all three)
 *   --tasks <list>          Comma-separated task ids (defaults to all)
 *   --dry-run               Do not call provider APIs (writes // DRY RUN cells)
 *   --timeout <ms>          Per-cell timeout (default 120000)
 *
 * All output lands under core/benchmarks/results/<runId>/.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  runBenchmark,
  listSuites,
  loadSuite,
  auditRun,
  extractCode,
  type ModelTarget,
  type Condition,
  type RunSummary,
} from '../../benchmarks/index.js';
import { loadDotEnv } from '../../benchmarks/adapters/base.js';

const DEFAULT_BENCH_ROOT = (cwd: string): string => path.join(cwd, 'benchmarks');

function parseModelList(spec: string): ModelTarget[] {
  return spec
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((token) => {
      const [provider, ...rest] = token.split('/');
      const id = rest.join('/');
      if (!provider || !id) {
        throw new Error(`Invalid --models token "${token}". Expected provider/id.`);
      }
      if (provider !== 'anthropic' && provider !== 'openai' && provider !== 'gemini') {
        throw new Error(`Unknown provider "${provider}". Use anthropic | openai | gemini.`);
      }
      return { provider, id, label: `${provider}/${id}` };
    });
}

function parseConditionList(spec: string): Condition[] {
  return spec
    .split(',')
    .map((s) => s.trim().toUpperCase() as Condition)
    .filter((s) => s.length > 0);
}

export async function commandBenchmarkList(cwd: string): Promise<void> {
  const suites = listSuites(DEFAULT_BENCH_ROOT(cwd) + '/suites');
  if (suites.length === 0) {
    console.log('No benchmark suites found under benchmarks/suites/.');
    return;
  }
  console.log('Available suites:');
  for (const s of suites) {
    console.log(`  - ${s}`);
  }
}

export async function commandBenchmarkRun(
  cwd: string,
  suiteId: string,
  flags: Record<string, string>,
): Promise<void> {
  loadDotEnv(cwd);
  const benchRoot = DEFAULT_BENCH_ROOT(cwd);
  const suitesDir = path.join(benchRoot, 'suites');
  const resultsDir = path.join(benchRoot, 'results');
  if (!flags.models) {
    throw new Error('Missing --models <provider/id,...>. Example: --models anthropic/claude-opus-4-7');
  }
  const models = parseModelList(flags.models);
  const conditions = flags.conditions ? parseConditionList(flags.conditions) : undefined;
  const taskFilter = flags.tasks ? flags.tasks.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  const cellTimeoutMs = flags.timeout ? parseInt(flags.timeout, 10) : undefined;
  const dryRun = flags['dry-run'] === 'true';

  const summary = await runBenchmark({
    suiteId,
    suitesDir,
    resultsDir,
    models,
    conditions,
    taskFilter,
    cellTimeoutMs,
    dryRun,
  });

  // Print a compact matrix.
  console.log('\n=== Violation rate matrix ===');
  for (const row of summary.matrix) {
    const rate = (row.meanViolationRate * 100).toFixed(1) + '%';
    console.log(
      `${row.condition.padEnd(22)} ${row.model.label.padEnd(32)} VR=${rate}  pass=${row.tasksPassing}  viol=${row.tasksWithViolations}  err=${row.cellsErrored}`,
    );
  }
}

/**
 * Re-audit a completed run: reads `<results>/raw/*.response.txt`,
 * re-extracts code, and re-runs `auditCheckpoint` against the suite's
 * rubric. Useful when the rubric is updated; deterministically produces
 * the same audit/*.audit.json contents from the same response files.
 */
export async function commandBenchmarkAudit(cwd: string, runDir: string): Promise<void> {
  const benchRoot = DEFAULT_BENCH_ROOT(cwd);
  const fullRun = path.isAbsolute(runDir) ? runDir : path.join(benchRoot, 'results', runDir);
  const manifestPath = path.join(fullRun, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Run manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    runId: string;
    suite: string;
    conditions: Condition[];
    models: ModelTarget[];
    tasks: string[];
  };
  const loaded = loadSuite(path.join(benchRoot, 'suites'), manifest.suite);
  const rawDir = path.join(fullRun, 'raw');
  const auditDir = path.join(fullRun, 'audit');
  fs.mkdirSync(auditDir, { recursive: true });

  const taskById = new Map(loaded.suite.tasks.map((t) => [t.id, t] as const));
  const files = fs.readdirSync(rawDir).filter((f) => f.endsWith('.response.txt'));
  let count = 0;
  for (const f of files) {
    const slug = f.replace(/\.response\.txt$/, '');
    const metaPath = path.join(rawDir, `${slug}.meta.json`);
    if (!fs.existsSync(metaPath)) continue;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
      taskId: string;
      condition: Condition;
      model: ModelTarget;
      startedAt: string;
      finishedAt: string;
      latencyMs: number;
      usage?: { inputTokens?: number; outputTokens?: number };
      error?: string;
    };
    const task = taskById.get(meta.taskId);
    if (!task) continue;
    const response = fs.readFileSync(path.join(rawDir, f), 'utf8');
    const audit = auditRun(task, {
      taskId: meta.taskId,
      condition: meta.condition,
      model: meta.model,
      startedAt: meta.startedAt,
      finishedAt: meta.finishedAt,
      latencyMs: meta.latencyMs,
      prompt: '',
      response,
      extractedCode: extractCode(response),
      usage: meta.usage,
      error: meta.error,
    });
    fs.writeFileSync(
      path.join(auditDir, `${slug}.audit.json`),
      JSON.stringify(audit, null, 2) + '\n',
      'utf8',
    );
    count += 1;
  }
  console.log(`Re-audited ${count} cells under ${fullRun}.`);
}

/**
 * Rebuild summary.json from the audit/*.audit.json files. Idempotent.
 */
export async function commandBenchmarkSummarize(cwd: string, runDir: string): Promise<void> {
  const benchRoot = DEFAULT_BENCH_ROOT(cwd);
  const fullRun = path.isAbsolute(runDir) ? runDir : path.join(benchRoot, 'results', runDir);
  const manifestPath = path.join(fullRun, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Run manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    runId: string;
    startedAt: string;
    suite: string;
    conditions: Condition[];
    models: ModelTarget[];
  };
  const auditDir = path.join(fullRun, 'audit');
  const cells: ReturnType<typeof auditRun>[] = [];
  for (const f of fs.readdirSync(auditDir).filter((x) => x.endsWith('.audit.json'))) {
    cells.push(JSON.parse(fs.readFileSync(path.join(auditDir, f), 'utf8')));
  }
  const matrix: RunSummary['matrix'] = [];
  for (const condition of manifest.conditions) {
    for (const model of manifest.models) {
      const subset = cells.filter(
        (c) =>
          c.condition === condition &&
          c.model.id === model.id &&
          c.model.provider === model.provider,
      );
      const tasksPassing = subset.filter((c) => c.ok && c.violationRate === 0).length;
      const tasksWithViolations = subset.filter((c) => c.ok && c.violationRate > 0).length;
      const cellsErrored = subset.filter((c) => !c.ok).length;
      const okSubset = subset.filter((c) => c.ok);
      const meanViolationRate =
        okSubset.length > 0
          ? okSubset.reduce((s, c) => s + c.violationRate, 0) / okSubset.length
          : 0;
      matrix.push({
        condition,
        model,
        meanViolationRate,
        tasksPassing,
        tasksWithViolations,
        cellsErrored,
      });
    }
  }
  const summary: RunSummary = {
    runId: manifest.runId,
    startedAt: manifest.startedAt,
    finishedAt: new Date().toISOString(),
    suite: manifest.suite,
    conditions: manifest.conditions,
    models: manifest.models,
    cells,
    matrix,
  };
  fs.writeFileSync(path.join(fullRun, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`Wrote summary.json (${cells.length} cells).`);
}
