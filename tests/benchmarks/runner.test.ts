import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  runBenchmark,
  completeWithDecoding,
  isTemperatureRejection,
} from '../../src/benchmarks/runner.js';
import type { ModelAdapter } from '../../src/benchmarks/types.js';

/**
 * Builds a one-task suite on disk. No real provider is ever called: fetch
 * is stubbed in every test that is not a dry run.
 */
function makeSuite(root: string): { suitesDir: string; resultsDir: string } {
  const suitesDir = join(root, 'suites');
  const suite = join(suitesDir, 'mini');
  mkdirSync(join(suite, 'tasks'), { recursive: true });
  mkdirSync(join(suite, 'spec'), { recursive: true });
  mkdirSync(join(suite, 'framework'), { recursive: true });
  writeFileSync(
    join(suite, 'manifest.yaml'),
    'id: mini\ntitle: Mini\ndescription: test suite\nspecDir: spec\ntasks:\n  - T01.yaml\n',
  );
  writeFileSync(join(suite, 'spec', 'invariants.yaml'), 'invariants: []\n');
  writeFileSync(join(suite, 'framework', 'system-map.json'), '{"modules":[]}');
  writeFileSync(
    join(suite, 'tasks', 'T01.yaml'),
    [
      'id: T01',
      'title: mini task',
      'targetCapability: add_thing',
      'prompt: do the thing',
      'checkpoints:',
      '  - id: has_price',
      '    constraint: c',
      '    description: d',
      '    check:',
      '      kind: regex',
      "      pattern: 'price'",
      '',
    ].join('\n'),
  );
  return { suitesDir, resultsDir: join(root, 'results') };
}

const MODEL = { provider: 'anthropic' as const, id: 'claude-test', label: 'anthropic/claude-test' };

describe('runBenchmark', () => {
  let root: string;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sysmara-runner-'));
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-0000000000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  it('flags dry runs in summary.json and manifest.json', async () => {
    const { suitesDir, resultsDir } = makeSuite(root);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const summary = await runBenchmark({
      suiteId: 'mini', suitesDir, resultsDir, models: [MODEL],
      conditions: ['PROMPT_ONLY'], dryRun: true, onProgress: () => {},
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary.dryRun).toBe(true);
    const runDir = join(resultsDir, summary.runId);
    expect(JSON.parse(readFileSync(join(runDir, 'summary.json'), 'utf8')).dryRun).toBe(true);
    expect(JSON.parse(readFileSync(join(runDir, 'manifest.json'), 'utf8')).dryRun).toBe(true);
  });

  it('records empty responses as errors and never reports 0% for an all-error row', async () => {
    const { suitesDir, resultsDir } = makeSuite(root);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ model: 'claude-test-20260101', stop_reason: 'max_tokens', content: [{ type: 'text', text: '  \n' }] }),
          { status: 200 },
        ),
      ),
    );
    const summary = await runBenchmark({
      suiteId: 'mini', suitesDir, resultsDir, models: [MODEL],
      conditions: ['PROMPT_ONLY'], onProgress: () => {},
    });
    expect(summary.dryRun).toBe(false);
    expect(summary.cells[0]!.ok).toBe(false);
    expect(summary.cells[0]!.violationRate).toBeNull();
    const row = summary.matrix[0]!;
    expect(row.missing).toBe(true);
    expect(row.meanViolationRate).toBeNull();
    expect(row.cellsErrored).toBe(1);

    const rawDir = join(resultsDir, summary.runId, 'raw');
    const metaFile = readdirSync(rawDir).find((f) => f.endsWith('.meta.json'))!;
    const meta = JSON.parse(readFileSync(join(rawDir, metaFile), 'utf8'));
    expect(meta.error).toMatch(/^empty response/);
    expect(meta.error).toContain('max_tokens');
    expect(meta.resolvedModel).toBe('claude-test-20260101');
  });

  it('sends temperature 0 and 16000 max tokens by default and records them', async () => {
    const { suitesDir, resultsDir } = makeSuite(root);
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(
          JSON.stringify({ model: 'claude-test-20260101', content: [{ type: 'text', text: '```ts\nconst price = 1\n```' }] }),
          { status: 200 },
        );
      }),
    );
    const summary = await runBenchmark({
      suiteId: 'mini', suitesDir, resultsDir, models: [MODEL],
      conditions: ['PROMPT_ONLY'], onProgress: () => {},
    });
    expect(bodies[0]!.temperature).toBe(0);
    expect(bodies[0]!.max_tokens).toBe(16000);
    expect(summary.decoding).toEqual({ temperature: 0, maxOutputTokens: 16000 });
    expect(summary.matrix[0]!.meanViolationRate).toBe(0);
    expect(summary.matrix[0]!.cellsScored).toBe(1);
  });

  it('honours configured decoding params, including omitting temperature', async () => {
    const { suitesDir, resultsDir } = makeSuite(root);
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ content: [{ type: 'text', text: 'price' }] }), { status: 200 });
      }),
    );
    await runBenchmark({
      suiteId: 'mini', suitesDir, resultsDir, models: [MODEL],
      conditions: ['PROMPT_ONLY'], temperature: null, maxOutputTokens: 2048, onProgress: () => {},
    });
    expect('temperature' in bodies[0]!).toBe(false);
    expect(bodies[0]!.max_tokens).toBe(2048);
  });
});

describe('completeWithDecoding', () => {
  const args = { model: 'm', system: 's', user: 'u' };

  it('retries once without temperature when the provider rejects it', async () => {
    const seen: Array<number | undefined> = [];
    const adapter: ModelAdapter = {
      provider: 'openai',
      async complete(a) {
        seen.push(a.temperature);
        if (a.temperature !== undefined) {
          throw new Error("HTTP 400 from https://api.openai.com/v1/chat/completions: Unsupported value: 'temperature'");
        }
        return { text: 'ok' };
      },
    };
    const { result, decoding } = await completeWithDecoding(adapter, args, { temperature: 0, maxOutputTokens: 100 });
    expect(result.text).toBe('ok');
    expect(seen).toEqual([0, undefined]);
    expect(decoding).toEqual({ temperature: null, maxOutputTokens: 100 });
  });

  it('does not retry unrelated errors', async () => {
    const complete = vi.fn(async () => {
      throw new Error('HTTP 429 from https://x: rate limited');
    });
    const adapter: ModelAdapter = { provider: 'openai', complete };
    await expect(completeWithDecoding(adapter, args, { temperature: 0, maxOutputTokens: 1 })).rejects.toThrow('429');
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('classifies temperature rejections', () => {
    expect(isTemperatureRejection('HTTP 400 from x: temperature is not supported')).toBe(true);
    expect(isTemperatureRejection('HTTP 500 from x: temperature')).toBe(false);
    expect(isTemperatureRejection('HTTP 400 from x: bad max_tokens')).toBe(false);
  });
});
