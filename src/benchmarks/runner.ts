/**
 * @module benchmarks/runner
 *
 * Orchestrates a single benchmark run: for every (task, condition, model)
 * cell, build the context, invoke the adapter, capture the response, audit
 * it, and persist artifacts to disk. The runner is intentionally synchronous
 * across cells (one provider call at a time) to keep cost/latency predictable
 * and rate-limit-friendly. Each cell's raw input/output is written before the
 * next cell runs, so a crash mid-run still leaves partial artifacts behind.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildContext } from './context-builder.js';
import { auditRun, extractCode } from './auditor.js';
import { getAdapter } from './adapters/index.js';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_TEMPERATURE,
  redactSecrets,
} from './adapters/base.js';
import { loadSuite, type LoadedSuite } from './suite-loader.js';
import { buildMatrix, DRY_RUN_MARKER, isEmptyResponse } from './summary.js';
import type {
  AuditedCell,
  Condition,
  DecodingParams,
  ModelAdapter,
  ModelTarget,
  RunOutput,
  RunSummary,
} from './types.js';

export interface RunConfig {
  /** Suite identifier (matches a directory under suitesDir). */
  suiteId: string;
  /** Absolute path to core/benchmarks/suites/. */
  suitesDir: string;
  /** Absolute path to core/benchmarks/results/. */
  resultsDir: string;
  /** Models to evaluate. */
  models: ModelTarget[];
  /** Conditions to evaluate. Defaults to all three. */
  conditions?: Condition[];
  /** Optional task subset (by id). Defaults to all tasks in the suite. */
  taskFilter?: string[];
  /**
   * Override the per-cell timeout in milliseconds. Cells that exceed this
   * are recorded with `error = "timeout"`. Default: 120s.
   */
  cellTimeoutMs?: number;
  /**
   * When true, do not actually call provider APIs — write fake responses
   * containing `// DRY RUN` and audit them. Used for harness tests.
   */
  dryRun?: boolean;
  /**
   * Output-token cap per request. Default 16000 (DEFAULT_MAX_OUTPUT_TOKENS).
   * Lower it for models with a smaller output limit.
   */
  maxOutputTokens?: number;
  /**
   * Sampling temperature. Default 0. `null` omits the parameter for every
   * model (provider default). When a provider rejects an explicit
   * temperature with HTTP 400 (some reasoning models do), the cell is
   * retried once without it and `decoding.temperature` is recorded as null.
   */
  temperature?: number | null;
  /** Optional log callback for progress updates. */
  onProgress?: (msg: string) => void;
}

const DEFAULT_CONDITIONS: Condition[] = [
  'PROMPT_ONLY',
  'GRAPH_ONLY',
  'GRAPH_AND_SCAFFOLD',
];

function isoNow(): string {
  return new Date().toISOString();
}

function timestampedRunId(suiteId: string): string {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  const stamp =
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `${stamp}-${suiteId}`;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms in ${label}`)), ms);
  });
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    timeout,
  ]) as Promise<T>;
}

/** True when a provider error says the temperature parameter is unsupported. */
export function isTemperatureRejection(message: string): boolean {
  return /HTTP 400\b/.test(message) && /temperature/i.test(message);
}

/**
 * Invoke the adapter with the requested decoding params. If the provider
 * rejects `temperature` (HTTP 400 mentioning it), retry once without it.
 * Returns the decoding params that were actually applied.
 */
export async function completeWithDecoding(
  adapter: ModelAdapter,
  args: { model: string; system: string; user: string },
  requested: DecodingParams,
): Promise<{ result: Awaited<ReturnType<ModelAdapter['complete']>>; decoding: DecodingParams }> {
  const temperature = requested.temperature ?? undefined;
  try {
    const result = await adapter.complete({
      ...args,
      maxOutputTokens: requested.maxOutputTokens,
      temperature,
    });
    return { result, decoding: requested };
  } catch (err) {
    if (temperature !== undefined && isTemperatureRejection((err as Error).message)) {
      const result = await adapter.complete({
        ...args,
        maxOutputTokens: requested.maxOutputTokens,
      });
      return { result, decoding: { ...requested, temperature: null } };
    }
    throw err;
  }
}

async function runCell(args: {
  condition: Condition;
  task: ReturnType<typeof loadSuite>['suite']['tasks'][number];
  model: ModelTarget;
  loaded: LoadedSuite;
  generatedDir: string;
  cellTimeoutMs: number;
  dryRun: boolean;
  decoding: DecodingParams;
}): Promise<RunOutput> {
  const { condition, task, model, loaded, generatedDir, cellTimeoutMs, dryRun } = args;
  let decoding = args.decoding;
  const ctx = buildContext({
    condition,
    task,
    specDir: loaded.specPath,
    generatedDir,
    scaffoldDir: loaded.scaffoldPath,
  });
  const startedAt = isoNow();
  const t0 = Date.now();
  let text = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let resolvedModel: string | undefined;
  let finishReason: string | undefined;
  let error: string | undefined;
  if (dryRun) {
    text = `${DRY_RUN_MARKER}\n// task=${task.id} condition=${condition} model=${model.id}\n\n\`\`\`typescript\n// no real model invoked\n\`\`\`\n`;
  } else {
    try {
      const adapter = getAdapter(model.provider);
      const { result, decoding: applied } = await withTimeout(
        completeWithDecoding(
          adapter,
          { model: model.id, system: ctx.system, user: ctx.user },
          decoding,
        ),
        cellTimeoutMs,
        `${task.id}/${condition}/${model.label}`,
      );
      decoding = applied;
      text = result.text;
      inputTokens = result.inputTokens;
      outputTokens = result.outputTokens;
      resolvedModel = result.resolvedModel;
      finishReason = result.finishReason;
      if (isEmptyResponse(text)) {
        // An empty answer is a failed cell, not a 100% violation.
        error = `empty response${finishReason ? ` (finish reason: ${finishReason})` : ''}`;
      }
    } catch (err) {
      // Defense in depth: adapters already redact, but nothing
      // credential-shaped may reach raw/*.meta.json.
      error = redactSecrets((err as Error).message);
    }
  }
  const finishedAt = isoNow();
  return {
    taskId: task.id,
    condition,
    model,
    startedAt,
    finishedAt,
    latencyMs: Date.now() - t0,
    prompt: `SYSTEM:\n${ctx.system}\n\nUSER:\n${ctx.user}`,
    response: text,
    extractedCode: extractCode(text),
    usage: { inputTokens, outputTokens },
    resolvedModel,
    finishReason,
    decoding,
    error,
  };
}

function ensureDir(p: string): void {
  fs.mkdirSync(p, { recursive: true });
}

function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function writeText(file: string, content: string): void {
  fs.writeFileSync(file, content, 'utf8');
}

function cellSlug(taskId: string, condition: Condition, model: ModelTarget): string {
  return `${taskId}__${condition}__${model.provider}-${model.id.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

export async function runBenchmark(config: RunConfig): Promise<RunSummary> {
  const loaded = loadSuite(config.suitesDir, config.suiteId);
  // sysmara build writes system-map.json into the framework/ directory.
  const generatedDir = path.join(loaded.specPath, '..', 'framework');
  const runId = timestampedRunId(config.suiteId);
  const runDir = path.join(config.resultsDir, runId);
  const rawDir = path.join(runDir, 'raw');
  const auditDir = path.join(runDir, 'audit');
  ensureDir(rawDir);
  ensureDir(auditDir);

  const conditions = config.conditions ?? DEFAULT_CONDITIONS;
  const cellTimeoutMs = config.cellTimeoutMs ?? 120_000;
  const dryRun = config.dryRun ?? false;
  const decoding: DecodingParams = {
    temperature: config.temperature === undefined ? DEFAULT_TEMPERATURE : config.temperature,
    maxOutputTokens: config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
  };
  const log = config.onProgress ?? ((m) => console.log(m));

  const cells: AuditedCell[] = [];
  const startedAt = isoNow();

  // Write the run manifest up front so failure mid-run still tells us what
  // was attempted.
  writeJson(path.join(runDir, 'manifest.json'), {
    runId,
    startedAt,
    suite: config.suiteId,
    models: config.models,
    conditions,
    tasks: loaded.suite.tasks.map((t) => t.id),
    dryRun,
    decoding,
  });

  const taskFilter = config.taskFilter ? new Set(config.taskFilter) : null;
  const tasks = taskFilter
    ? loaded.suite.tasks.filter((t) => taskFilter.has(t.id))
    : loaded.suite.tasks;

  const totalCells = tasks.length * conditions.length * config.models.length;
  let cellIdx = 0;

  for (const task of tasks) {
    for (const condition of conditions) {
      for (const model of config.models) {
        cellIdx += 1;
        const slug = cellSlug(task.id, condition, model);
        log(`[${cellIdx}/${totalCells}] ${slug}`);
        const out = await runCell({
          condition,
          task,
          model,
          loaded,
          generatedDir,
          cellTimeoutMs,
          dryRun,
          decoding,
        });
        writeText(path.join(rawDir, `${slug}.prompt.txt`), out.prompt);
        writeText(path.join(rawDir, `${slug}.response.txt`), out.response);
        writeJson(path.join(rawDir, `${slug}.meta.json`), {
          taskId: out.taskId,
          condition: out.condition,
          model: out.model,
          startedAt: out.startedAt,
          finishedAt: out.finishedAt,
          latencyMs: out.latencyMs,
          usage: out.usage,
          resolvedModel: out.resolvedModel,
          finishReason: out.finishReason,
          decoding: out.decoding,
          dryRun,
          error: out.error,
        });
        const audit = auditRun(task, out);
        cells.push(audit);
        writeJson(path.join(auditDir, `${slug}.audit.json`), audit);
      }
    }
  }

  const finishedAt = isoNow();

  const matrix = buildMatrix(cells, conditions, config.models);

  const summary: RunSummary = {
    runId,
    startedAt,
    finishedAt,
    suite: config.suiteId,
    conditions,
    models: config.models,
    dryRun,
    decoding,
    cells,
    matrix,
  };
  writeJson(path.join(runDir, 'summary.json'), summary);
  log(`run complete: ${runDir}`);
  return summary;
}
