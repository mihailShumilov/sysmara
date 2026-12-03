import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  diagnosticLine,
  parseSpecsEchoingDiagnostics,
  parseSpecsOrExit,
  parseSpecsOrExitListingDiagnostics,
  printDiagnosticLines,
  printJson,
  writeTextFile,
} from '../../src/cli/shared.js';
import type { Diagnostic } from '../../src/types/index.js';
import { createTestProject, ExitCalled, type TestProject } from './commands/test-project.js';

const BROKEN = 'capabilities:\n  - name: broken_cap\n    module: nowhere\n';

describe('cli/shared', () => {
  let project: TestProject;
  let errors: string[];

  beforeEach(async () => {
    project = await createTestProject();
    errors = [];
    vi.mocked(console.error).mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
  });
  afterEach(async () => {
    await project.cleanup();
  });

  it('printJson pretty-prints with two spaces', () => {
    printJson({ a: [1] });
    expect(project.stdout()).toBe('{\n  "a": [\n    1\n  ]\n}');
  });

  it('diagnosticLine / printDiagnosticLines', () => {
    expect(diagnosticLine({ severity: 'warning', message: 'm' })).toBe('[WARNING] m');
    const diagnostic: Diagnostic = { code: 'X', severity: 'error', message: 'boom', source: 's' };
    printDiagnosticLines([diagnostic], '    ');
    expect(project.stdout()).toBe('    [ERROR] boom');
  });

  it('writeTextFile creates parent directories', async () => {
    const file = join(project.dir, 'a', 'b', 'c.txt');
    await writeTextFile(file, 'hi');
    expect(await readFile(file, 'utf-8')).toBe('hi');
  });

  it('all loaders return specs for a valid project', async () => {
    for (const load of [
      () => parseSpecsOrExit(project.dir, project.config),
      () => parseSpecsOrExitListingDiagnostics(project.dir, project.config),
      () => parseSpecsEchoingDiagnostics(project.dir, project.config, false),
    ]) {
      const specs = await load();
      expect(specs.capabilities.length).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
  });

  describe('on parse failure', () => {
    beforeEach(async () => {
      await project.writeSpec('capabilities.yaml', BROKEN);
      project.clearOutput();
    });

    it('parseSpecsOrExit points at sysmara validate', async () => {
      await expect(parseSpecsOrExit(project.dir, project.config)).rejects.toEqual(new ExitCalled(1));
      expect(errors).toEqual([expect.stringContaining('Failed to parse specs. Run "sysmara validate" for details.')]);
      expect(project.stdout()).toBe('');
    });

    it('parseSpecsOrExitListingDiagnostics lists diagnostics on stdout', async () => {
      await expect(parseSpecsOrExitListingDiagnostics(project.dir, project.config)).rejects.toEqual(new ExitCalled(1));
      expect(errors).toEqual([expect.stringMatching(/Failed to parse specs\.$/)]);
      expect(project.stdout()).toMatch(/^ {2}\[ERROR\] /);
    });

    it('parseSpecsEchoingDiagnostics prints JSON in json mode', async () => {
      await expect(
        parseSpecsEchoingDiagnostics(project.dir, project.config, true, {
          failureJson: (diagnostics) => ({ success: false, stage: 'parse', diagnostics }),
        }),
      ).rejects.toEqual(new ExitCalled(1));
      expect(Object.keys(project.json())).toEqual(['success', 'stage', 'diagnostics']);
      expect(errors).toEqual([]);
    });

    it('parseSpecsEchoingDiagnostics echoes diagnostics and asks to fix them in text mode', async () => {
      await expect(parseSpecsEchoingDiagnostics(project.dir, project.config, false, { indent: '    ' })).rejects.toEqual(
        new ExitCalled(1),
      );
      expect(project.stdout()).toMatch(/^ {4}\[ERROR\] /);
      expect(errors).toEqual([expect.stringContaining('Failed to parse specs. Fix the errors above and try again.')]);
    });
  });
});
