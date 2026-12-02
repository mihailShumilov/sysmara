import { describe, it, expect } from 'vitest';
import { buildMatrix, formatViolationRate, isEmptyResponse } from '../../src/benchmarks/summary.js';
import { auditRun, extractCode } from '../../src/benchmarks/auditor.js';
import type { AuditedCell, BenchmarkTask, ModelTarget, RunOutput } from '../../src/benchmarks/types.js';

const M: ModelTarget = { provider: 'anthropic', id: 'm1', label: 'anthropic/m1' };
const M2: ModelTarget = { provider: 'openai', id: 'm2', label: 'openai/m2' };

function cell(taskId: string, vr: number | null, model: ModelTarget = M): AuditedCell {
  return {
    taskId,
    condition: 'PROMPT_ONLY',
    model,
    checkpoints: [],
    violationRate: vr,
    ok: vr !== null,
    ...(vr === null ? { error: 'boom' } : {}),
  };
}

const task: BenchmarkTask = {
  id: 'T99',
  title: 't',
  prompt: 'p',
  targetCapability: 'c',
  checkpoints: [
    { id: 'a', constraint: 'x', description: 'd', check: { kind: 'regex', pattern: 'price' } },
  ],
};

function output(response: string, error?: string): RunOutput {
  return {
    taskId: 'T99',
    condition: 'PROMPT_ONLY',
    model: M,
    startedAt: '',
    finishedAt: '',
    latencyMs: 0,
    prompt: '',
    response,
    extractedCode: extractCode(response),
    ...(error ? { error } : {}),
  };
}

describe('isEmptyResponse', () => {
  it.each(['', ' ', '\n\t  \n'])('treats %j as empty', (s) => {
    expect(isEmptyResponse(s)).toBe(true);
  });
  it('treats any visible text as non-empty', () => {
    expect(isEmptyResponse(' x ')).toBe(false);
  });
});

describe('auditRun error handling', () => {
  it('records an empty response as an error, not a violation', () => {
    const a = auditRun(task, output('   \n'));
    expect(a.ok).toBe(false);
    expect(a.violationRate).toBeNull();
    expect(a.error).toBe('empty response');
    expect(a.checkpoints).toEqual([]);
  });

  it('records adapter errors as unscored', () => {
    const a = auditRun(task, output('', 'HTTP 500 from https://x/y'));
    expect(a.ok).toBe(false);
    expect(a.violationRate).toBeNull();
    expect(a.error).toBe('HTTP 500 from https://x/y');
  });

  it('scores a normal response', () => {
    const a = auditRun(task, output('```ts\nconst price = 1;\n```'));
    expect(a.ok).toBe(true);
    expect(a.violationRate).toBe(0);
    expect(a.error).toBeUndefined();
  });
});

describe('buildMatrix', () => {
  it('excludes errored cells from the mean and counts them', () => {
    const rows = buildMatrix([cell('T1', 0), cell('T2', 0.5), cell('T3', null)], ['PROMPT_ONLY'], [M]);
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r.meanViolationRate).toBeCloseTo(0.25);
    expect(r.missing).toBe(false);
    expect(r.cellsTotal).toBe(3);
    expect(r.cellsScored).toBe(2);
    expect(r.cellsErrored).toBe(1);
    expect(r.tasksPassing).toBe(1);
    expect(r.tasksWithViolations).toBe(1);
  });

  it('marks a row as missing (null, not 0%) when every cell errored', () => {
    const rows = buildMatrix([cell('T1', null), cell('T2', null)], ['PROMPT_ONLY'], [M]);
    const r = rows[0]!;
    expect(r.meanViolationRate).toBeNull();
    expect(r.missing).toBe(true);
    expect(r.cellsErrored).toBe(2);
    expect(r.cellsScored).toBe(0);
    expect(formatViolationRate(r)).toMatch(/n\/a/);
  });

  it('marks a row with no cells at all as missing', () => {
    const rows = buildMatrix([], ['GRAPH_ONLY'], [M]);
    expect(rows[0]!.missing).toBe(true);
    expect(rows[0]!.cellsTotal).toBe(0);
  });

  it('keeps models apart', () => {
    const rows = buildMatrix([cell('T1', 1, M), cell('T1', 0, M2)], ['PROMPT_ONLY'], [M, M2]);
    expect(rows.map((r) => r.meanViolationRate)).toEqual([1, 0]);
  });

  it('formats scored rows as a percentage', () => {
    const rows = buildMatrix([cell('T1', 0.125)], ['PROMPT_ONLY'], [M]);
    expect(formatViolationRate(rows[0]!)).toBe('12.5%');
  });
});
