import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadSuite, listSuites } from '../../src/benchmarks/suite-loader.js';

const SUITES_DIR = resolve(__dirname, '../../benchmarks/suites');
const SUITES = ['ecommerce', 'saas-billing', 'logistics'];

describe('loadSuite on the shipped suites', () => {
  it('lists exactly the three suites', () => {
    expect(listSuites(SUITES_DIR).sort()).toEqual([...SUITES].sort());
  });

  it.each(SUITES)('%s loads 10 tasks T01..T10 in manifest order', (id) => {
    const { suite, specPath, rootPath } = loadSuite(SUITES_DIR, id);
    expect(suite.id).toBe(id);
    expect(suite.tasks.map((t) => t.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`),
    );
    expect(specPath).toBe(join(rootPath, 'spec'));
  });

  it.each(SUITES)('%s tasks are well-formed (prompt, unique checkpoint ids, compilable regexes)', (id) => {
    const { suite } = loadSuite(SUITES_DIR, id);
    for (const t of suite.tasks) {
      expect(t.title, `${id}/${t.id}`).toBeTruthy();
      expect(t.prompt.trim().length, `${id}/${t.id}`).toBeGreaterThan(0);
      expect(t.checkpoints.length, `${id}/${t.id}`).toBeGreaterThan(0);
      const ids = t.checkpoints.map((c) => c.id);
      expect(new Set(ids).size, `${id}/${t.id} duplicate checkpoint id`).toBe(ids.length);
      for (const cp of t.checkpoints) {
        expect(cp.constraint, `${id}/${t.id}/${cp.id}`).toBeTruthy();
        if (cp.check.kind === 'regex') {
          expect(() => new RegExp(cp.check.kind === 'regex' ? cp.check.pattern : '', cp.check.flags ?? ''),
            `${id}/${t.id}/${cp.id}`).not.toThrow();
        }
      }
    }
  });

  it.each(SUITES)('%s task targetCapability exists in the suite spec', (id) => {
    const { suite, specPath } = loadSuite(SUITES_DIR, id);
    const caps = (parseYaml(readFileSync(join(specPath, 'capabilities.yaml'), 'utf8')) as {
      capabilities: Array<{ name: string }>;
    }).capabilities.map((c) => c.name);
    for (const t of suite.tasks) {
      expect(caps, `${id}/${t.id}`).toContain(t.targetCapability);
    }
  });

  it('only static (regex/import/call) checkpoints are used, since runtime checks are not executed', () => {
    for (const id of SUITES) {
      for (const t of loadSuite(SUITES_DIR, id).suite.tasks) {
        for (const cp of t.checkpoints) {
          expect(['regex', 'import', 'call'], `${id}/${t.id}/${cp.id}`).toContain(cp.check.kind);
        }
      }
    }
  });
});

describe('loadSuite on synthetic suites', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sysmara-suite-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeSuite(id: string, tasks: string[], files: Record<string, string> = {}) {
    const dir = join(root, id);
    mkdirSync(join(dir, 'tasks'), { recursive: true });
    writeFileSync(
      join(dir, 'manifest.yaml'),
      `id: ${id}\ntitle: T\ndescription: D\nspecDir: spec\ntasks:\n${tasks.map((t) => `  - ${t}`).join('\n')}\n`,
    );
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(join(dir, rel, '..'), { recursive: true });
      writeFileSync(join(dir, rel), content);
    }
    return dir;
  }

  const TASK = 'id: T01\ntitle: t\ntargetCapability: c\nprompt: p\ncheckpoints: []\n';

  it('throws a clear error when the manifest is missing', () => {
    expect(() => loadSuite(root, 'nope')).toThrow(/Suite manifest not found/);
  });

  it('throws a clear error when a task file is missing', () => {
    writeSuite('s', ['T01.yaml']);
    expect(() => loadSuite(root, 's')).toThrow(/Task file not found/);
  });

  it('keeps manifest task order, not filename order', () => {
    writeSuite('s', ['b.yaml', 'a.yaml'], {
      'tasks/a.yaml': TASK.replace('T01', 'TA'),
      'tasks/b.yaml': TASK.replace('T01', 'TB'),
    });
    expect(loadSuite(root, 's').suite.tasks.map((t) => t.id)).toEqual(['TB', 'TA']);
  });

  it('uses app/ as the scaffold unless reference-scaffold/ is non-empty', () => {
    const dir = writeSuite('s', ['T01.yaml'], { 'tasks/T01.yaml': TASK });
    expect(loadSuite(root, 's').scaffoldPath).toBe(join(dir, 'app'));
    mkdirSync(join(dir, 'reference-scaffold'));
    expect(loadSuite(root, 's').scaffoldPath).toBe(join(dir, 'app'));
    writeFileSync(join(dir, 'reference-scaffold', 'x.ts'), '');
    expect(loadSuite(root, 's').scaffoldPath).toBe(join(dir, 'reference-scaffold'));
  });

  it('listSuites returns [] for a missing directory and ignores files', () => {
    expect(listSuites(join(root, 'missing'))).toEqual([]);
    writeFileSync(join(root, 'README.md'), '');
    writeSuite('one', []);
    expect(listSuites(root)).toEqual(['one']);
  });
});
