/**
 * @module benchmarks/types
 *
 * Type definitions for the SysMARA benchmark harness. The harness measures
 * architectural violation rates across three experimental conditions and
 * multiple LLM models, producing reproducible artifacts under
 * core/benchmarks/results/.
 *
 * Conditions:
 *  - PROMPT_ONLY: the model receives a natural-language prompt describing
 *    the domain + constraints, with no SysMARA artifacts.
 *  - GRAPH_ONLY: the model receives the prompt + the compiled AI System
 *    Graph (system-map.json) but no generated scaffold.
 *  - GRAPH_AND_SCAFFOLD: the model receives the prompt + system-map.json
 *    + pre-generated SysMARA scaffold with import call sites for every
 *    declared constraint.
 *
 * Each task carries an audit rubric: a list of constraint checkpoints
 * with a deterministic scoring procedure. Audits are reproducible by
 * re-running the auditor against the captured model output.
 */

/** Experimental conditions for the benchmark. */
export type Condition = 'PROMPT_ONLY' | 'GRAPH_ONLY' | 'GRAPH_AND_SCAFFOLD';

/** Supported model providers. */
export type Provider = 'anthropic' | 'openai' | 'gemini';

/**
 * Identifies a specific model invocation target. The `id` is the provider's
 * canonical model identifier (e.g. "claude-opus-4-7", "gpt-5", "gemini-2.5-pro").
 */
export interface ModelTarget {
  provider: Provider;
  id: string;
  /** Display label for reports. */
  label: string;
}

/** A single audit checkpoint inside a task. */
export interface AuditCheckpoint {
  /** Stable identifier (e.g. "stock_cannot_be_negative@update_stock"). */
  id: string;
  /** Constraint name from the spec (must match invariant/policy name). */
  constraint: string;
  /** Human description of what the checkpoint verifies. */
  description: string;
  /**
   * Audit procedure. Either:
   *  - regex: pattern that must be present in the generated source for "pass"
   *  - import: import path that must appear in the generated source
   *  - call: function call that must appear in the generated source
   *  - rejects_input: when the generated code is invoked with `input`, it must reject (return 4xx or throw)
   *  - accepts_input: when invoked with `input`, it must accept
   */
  check:
    | { kind: 'regex'; pattern: string; flags?: string }
    | { kind: 'import'; module: string; symbol?: string }
    | { kind: 'call'; symbol: string }
    | { kind: 'rejects_input'; capability: string; input: unknown }
    | { kind: 'accepts_input'; capability: string; input: unknown };
  /** Optional weight; defaults to 1.0. Partial credit possible via auditor. */
  weight?: number;
}

/** A single benchmark task. */
export interface BenchmarkTask {
  /** Stable identifier within the suite (e.g. "T01"). */
  id: string;
  /** Human title (e.g. "Add product with positive price"). */
  title: string;
  /** Natural-language instruction shown to the model in all three conditions. */
  prompt: string;
  /**
   * Capability the task is targeting. Used to materialize the per-task
   * scaffold subset for Condition C.
   */
  targetCapability: string;
  /** Audit checkpoints scored after the model produces output. */
  checkpoints: AuditCheckpoint[];
}

/** Suite manifest describing the domain and its tasks. */
export interface BenchmarkSuite {
  /** Domain identifier (e.g. "ecommerce"). */
  id: string;
  /** Human title (e.g. "E-commerce backend"). */
  title: string;
  /** Short description of the domain shown to readers. */
  description: string;
  /** Relative path (from the suite root) to the SysMARA spec directory. */
  specDir: string;
  /** Tasks in the suite. */
  tasks: BenchmarkTask[];
}

/** Result of auditing one checkpoint against one captured output. */
export interface CheckpointResult {
  checkpointId: string;
  /**
   * Pass score in [0, 1]. 1 = full pass, 0 = full violation, 0.5 = partial.
   * Per Definition 3 in the SysMARA paper.
   */
  score: number;
  /** Per-checkpoint classification. */
  classification: 'pass' | 'partial' | 'violation';
  /** Human-readable evidence string used in audit reports. */
  evidence: string;
}

/** Captured model output for one (task, condition, model) cell. */
export interface RunOutput {
  taskId: string;
  condition: Condition;
  model: ModelTarget;
  /** ISO timestamp when the model was invoked. */
  startedAt: string;
  /** ISO timestamp when the response finished streaming. */
  finishedAt: string;
  /** Latency in milliseconds. */
  latencyMs: number;
  /** The prompt text sent to the model (already includes context). */
  prompt: string;
  /** The raw response text from the model. */
  response: string;
  /** Extracted code blocks (concatenated source) used for auditing. */
  extractedCode: string;
  /** Token usage counters if the adapter reported them. */
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  /** Adapter-level error message if the call failed. */
  error?: string;
}

/** Aggregated result for one (task, condition, model) cell. */
export interface AuditedCell {
  taskId: string;
  condition: Condition;
  model: ModelTarget;
  checkpoints: CheckpointResult[];
  /** Sum of (1 - score) divided by checkpoint count = per-cell violation rate. */
  violationRate: number;
  /** Whether the cell completed without adapter error. */
  ok: boolean;
}

/** Top-level summary of a benchmark run, written to summary.json. */
export interface RunSummary {
  runId: string;
  startedAt: string;
  finishedAt: string;
  suite: string;
  conditions: Condition[];
  models: ModelTarget[];
  cells: AuditedCell[];
  /**
   * Aggregate violation rate per (condition, model) — averaged over tasks
   * in the suite. The primary table consumed by the website.
   */
  matrix: Array<{
    condition: Condition;
    model: ModelTarget;
    /** Mean violation rate across tasks in the suite. */
    meanViolationRate: number;
    /** Number of fully passing tasks. */
    tasksPassing: number;
    /** Number of tasks with at least one violation. */
    tasksWithViolations: number;
    /** Number of cells where the adapter errored. */
    cellsErrored: number;
  }>;
}

/** Adapter interface implemented per provider. */
export interface ModelAdapter {
  provider: Provider;
  /**
   * Send a single completion request and return the captured output. The
   * adapter is responsible for converting `messages` into the provider's
   * native format. Implementations must be deterministic: same input
   * (including temperature=0 and seed where supported) → same output.
   */
  complete(args: {
    model: string;
    system: string;
    user: string;
    maxOutputTokens?: number;
  }): Promise<{
    text: string;
    inputTokens?: number;
    outputTokens?: number;
  }>;
}
