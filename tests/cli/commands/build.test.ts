import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { commandBuild } from '../../../src/cli/commands/build.js';
import { createTestProject, ExitCalled } from './test-project.js';
import type { TestProject } from './test-project.js';

interface BuildJson {
  success: boolean;
  specs: Record<string, number>;
  graph: { nodes: number; edges: number };
  compiled: { files: number };
  diagnostics: { totalErrors: number; totalWarnings: number; diagnostics: Array<{ code: string; severity: string; path?: string }> };
  validationIssues: Array<{ code: string; severity: string }>;
}

let project: TestProject;

beforeEach(async () => {
  project = await createTestProject();
});

afterEach(async () => {
  await project.cleanup();
});

describe('commandBuild on a freshly initialised project', () => {
  it('reports AX207 as an error and AX501 as a warning, then exits 1', async () => {
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<BuildJson>();
    expect(out.success).toBe(false);
    expect(out.specs).toEqual({ entities: 1, capabilities: 2, policies: 1, invariants: 1, modules: 1, flows: 1 });
    expect(out.graph).toEqual({ nodes: 13, edges: 15 });
    expect(out.compiled).toEqual({ files: 6 });
    expect(out.diagnostics.diagnostics.map((d) => [d.code, d.severity, d.path])).toEqual([
      ['AX207', 'error', 'flows.user_registration.steps.send_welcome_email.action'],
      ['AX501', 'warning', 'safeEditZones.app/generated/**'],
    ]);
    expect(out.validationIssues.map((d) => [d.code, d.severity])).toEqual([['UNRESOLVED_STEP_ACTION', 'warning']]);
  });

  it('prints "Build completed with errors." in text mode', async () => {
    await expect(commandBuild(project.dir, project.config, false)).rejects.toThrow(ExitCalled);
    expect(project.stdout()).toContain('Build completed with errors.');
  });

  it('writes every artifact before exiting', async () => {
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    for (const file of [
      '.framework/system-graph.json',
      '.framework/system-map.json',
      '.framework/generated-manifest.json',
      '.framework/diagnostics.json',
      'app/generated/routes/create_user.ts',
      'app/capabilities/create_user.ts',
      'app/server.ts',
    ]) {
      await expect(access(join(project.dir, file)), file).resolves.toBeUndefined();
    }
  });

  it('scaffolds implement-mode handlers by default', async () => {
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const handler = await readFile(join(project.dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain("const repo = orm.repository<User>('user', 'create_user');");
  });

  it('scaffolds stub handlers with implement: false', async () => {
    await expect(commandBuild(project.dir, project.config, true, { implement: false })).rejects.toThrow(ExitCalled);
    const handler = await readFile(join(project.dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain("throw new Error('Not implemented: create_user');");
  });

  // BUG: the init template's flow step `send_welcome_email` (cli/commands/init.ts ~line 205)
  // is not a capability. crossValidate reports it as a warning (UNRESOLVED_STEP_ACTION)
  // but diagnostics/engine.ts AX207 (~line 241) reports it as an *error*, so
  // `sysmara init && sysmara build` ends with "Build completed with errors." and exit 1.
  it.fails('builds without errors', async () => {
    await commandBuild(project.dir, project.config, true);
    expect(project.json<BuildJson>().success).toBe(true);
  });

  // BUG: diagnostics/engine.ts checkSafety AX501 (~line 629) looks up the zone path
  // literally in the manifest. Zone paths are globs relative to the project root
  // ('app/generated/**') while manifest paths are relative to generatedDir
  // ('routes/create_user.ts'), so AX501 fires on every project with a generated zone.
  it.fails('does not report AX501 for a generated zone covered by the manifest', async () => {
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const codes = project.json<BuildJson>().diagnostics.diagnostics.map((d) => d.code);
    expect(codes).not.toContain('AX501');
  });
});
