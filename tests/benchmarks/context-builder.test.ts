import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildContext,
  renderPromptOnlyDomainContext,
  renderScaffoldContext,
  readSystemMap,
} from '../../src/benchmarks/context-builder.js';
import { loadSuite } from '../../src/benchmarks/suite-loader.js';
import type { BenchmarkTask } from '../../src/benchmarks/types.js';

const SUITES_DIR = resolve(__dirname, '../../benchmarks/suites');

const TASK: BenchmarkTask = {
  id: 'T01',
  title: 'Add product',
  prompt: 'Implement POST /products.',
  targetCapability: 'add_product',
  checkpoints: [],
};

describe('context-builder', () => {
  let root: string;
  let specDir: string;
  let generatedDir: string;
  let scaffoldDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sysmara-ctx-'));
    specDir = join(root, 'spec');
    generatedDir = join(root, 'framework');
    scaffoldDir = join(root, 'app');
    mkdirSync(specDir);
    mkdirSync(generatedDir);
    for (const d of ['capabilities', 'invariants', 'policies']) mkdirSync(join(scaffoldDir, d), { recursive: true });
    writeFileSync(join(specDir, 'invariants.yaml'), 'invariants:\n  - name: price_must_be_positive\n');
    writeFileSync(join(specDir, 'capabilities.yaml'), 'capabilities:\n  - name: add_product\n');
    writeFileSync(join(specDir, 'unrelated.yaml'), 'SHOULD_NOT_APPEAR: true\n');
    writeFileSync(join(generatedDir, 'system-map.json'), '{"modules":["SYSTEM_MAP_MARKER"]}');
    writeFileSync(join(scaffoldDir, 'capabilities', 'add_product.ts'), '// CAP add_product');
    writeFileSync(join(scaffoldDir, 'capabilities', 'other_cap.ts'), '// CAP other_cap');
    writeFileSync(join(scaffoldDir, 'invariants', 'z_inv.ts'), '// INV z');
    writeFileSync(join(scaffoldDir, 'invariants', 'a_inv.ts'), '// INV a');
    writeFileSync(join(scaffoldDir, 'invariants', 'notes.md'), 'NOT_TS');
    writeFileSync(join(scaffoldDir, 'policies', 'p.ts'), '// POL p');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const build = (condition: 'PROMPT_ONLY' | 'GRAPH_ONLY' | 'GRAPH_AND_SCAFFOLD') =>
    buildContext({ condition, task: TASK, specDir, generatedDir, scaffoldDir });

  it('every condition carries the same task header and prompt', () => {
    for (const c of ['PROMPT_ONLY', 'GRAPH_ONLY', 'GRAPH_AND_SCAFFOLD'] as const) {
      const { user } = build(c);
      expect(user.startsWith('# Task T01: Add product\n\nImplement POST /products.\n')).toBe(true);
    }
  });

  it('PROMPT_ONLY includes the known spec YAML files and no graph or scaffold', () => {
    const { system, user } = build('PROMPT_ONLY');
    expect(user).toContain('### invariants.yaml');
    expect(user).toContain('price_must_be_positive');
    expect(user).toContain('### capabilities.yaml');
    expect(user).not.toContain('SHOULD_NOT_APPEAR');
    expect(user).not.toContain('SYSTEM_MAP_MARKER');
    expect(user).not.toContain('// CAP');
    expect(system).not.toMatch(/System Graph/);
  });

  it('GRAPH_ONLY includes system-map.json, no YAML and no scaffold, and a graph system suffix', () => {
    const { system, user } = build('GRAPH_ONLY');
    expect(user).toContain('## AI System Graph (system-map.json)');
    expect(user).toContain('SYSTEM_MAP_MARKER');
    expect(user).not.toContain('### invariants.yaml');
    expect(user).not.toContain('// CAP');
    expect(system).toMatch(/AI System Graph/);
    expect(system).not.toMatch(/scaffold/i);
  });

  it('GRAPH_AND_SCAFFOLD adds the target capability stub and all invariant/policy stubs, sorted', () => {
    const { system, user } = build('GRAPH_AND_SCAFFOLD');
    expect(user).toContain('SYSTEM_MAP_MARKER');
    expect(user).toContain('// CAP add_product');
    expect(user).not.toContain('// CAP other_cap');
    expect(user).toContain('// POL p');
    expect(user).not.toContain('NOT_TS');
    expect(user.indexOf('// INV a')).toBeLessThan(user.indexOf('// INV z'));
    expect(system).toMatch(/scaffold/i);
  });

  it('system prompts nest: PROMPT_ONLY ⊂ GRAPH_ONLY ⊂ GRAPH_AND_SCAFFOLD', () => {
    const a = build('PROMPT_ONLY').system;
    const b = build('GRAPH_ONLY').system;
    const c = build('GRAPH_AND_SCAFFOLD').system;
    expect(b.startsWith(a)).toBe(true);
    expect(c.startsWith(b)).toBe(true);
  });

  it('is deterministic', () => {
    expect(build('GRAPH_AND_SCAFFOLD')).toEqual(build('GRAPH_AND_SCAFFOLD'));
  });

  it('throws a helpful error when system-map.json is missing', () => {
    rmSync(join(generatedDir, 'system-map.json'));
    expect(() => build('GRAPH_ONLY')).toThrow(/sysmara build/);
    expect(() => readSystemMap(generatedDir)).toThrow(/system-map.json not found/);
  });

  it('throws when the scaffold directory is missing', () => {
    expect(() => renderScaffoldContext(join(root, 'nope'), 'add_product')).toThrow(/scaffold directory not found/);
  });

  it('PROMPT_ONLY domain context renders from the real ecommerce spec', () => {
    const { specPath } = loadSuite(SUITES_DIR, 'ecommerce');
    const text = renderPromptOnlyDomainContext(specPath);
    expect(text).toContain('### invariants.yaml');
    expect(text).toContain('price_must_be_positive');
  });
});
