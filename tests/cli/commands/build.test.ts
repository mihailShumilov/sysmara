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
  it('reports no diagnostics and succeeds', async () => {
    await commandBuild(project.dir, project.config, true);
    const out = project.json<BuildJson>();
    expect(out.success).toBe(true);
    expect(out.specs).toEqual({ entities: 1, capabilities: 2, policies: 1, invariants: 1, modules: 1, flows: 1 });
    expect(out.graph).toEqual({ nodes: 13, edges: 15 });
    expect(out.compiled).toEqual({ files: 12 });
    expect(out.diagnostics.diagnostics).toEqual([]);
    expect(out.validationIssues).toEqual([]);
  });

  it('prints "Build completed successfully." in text mode', async () => {
    await commandBuild(project.dir, project.config, false);
    expect(project.stdout()).toContain('Build completed successfully.');
  });

  it('writes every artifact', async () => {
    await commandBuild(project.dir, project.config, true);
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
    await commandBuild(project.dir, project.config, true);
    const handler = await readFile(join(project.dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain('const repo = orm.repository<User>(wiring.entity, wiring.capability);');
    expect(handler).toContain("import { wiring } from '../generated/wiring/capabilities/create_user.js';");
  });

  it('scaffolds stub handlers with implement: false', async () => {
    await commandBuild(project.dir, project.config, true, { implement: false });
    const handler = await readFile(join(project.dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(handler).toContain("throw new Error('Not implemented: create_user');");
  });

  it('builds without errors', async () => {
    await commandBuild(project.dir, project.config, true);
    expect(project.json<BuildJson>().success).toBe(true);
  });

  it('reports a flow step with an unknown action as an error in both validation and diagnostics, then exits 1', async () => {
    await project.writeSpec('flows.yaml', `flows:
  - name: user_registration
    description: Registration
    trigger: create_user
    module: users
    steps:
      - name: send_welcome_email
        action: send_welcome_email
        onFailure: skip
`);
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<BuildJson>();
    expect(out.success).toBe(false);
    expect(out.diagnostics.diagnostics.filter((d) => d.code === 'AX207').map((d) => [d.severity, d.path])).toEqual([
      ['error', 'flows.user_registration.steps.send_welcome_email.action'],
    ]);
    expect(out.validationIssues.map((d) => [d.code, d.severity])).toEqual([['UNRESOLVED_STEP_ACTION', 'error']]);
  });

  it('reports a flow step with an unknown compensation as an error in both validation and diagnostics, then exits 1', async () => {
    await project.writeSpec('flows.yaml', `flows:
  - name: user_registration
    description: Registration
    trigger: create_user
    module: users
    steps:
      - name: register
        action: create_user
        onFailure: compensate
        compensation: delete_user_account
`);
    await expect(commandBuild(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<BuildJson>();
    expect(out.success).toBe(false);
    expect(out.diagnostics.diagnostics.filter((d) => d.code === 'AX210').map((d) => [d.severity, d.path])).toEqual([
      ['error', 'flows.user_registration.steps.register.compensation'],
    ]);
    expect(out.validationIssues.map((d) => [d.code, d.severity])).toEqual([['UNRESOLVED_COMPENSATION_REF', 'error']]);
  });

  it('prints "Build completed with errors." in text mode when diagnostics contain errors', async () => {
    await project.writeSpec('flows.yaml', `flows:
  - name: user_registration
    description: Registration
    trigger: create_user
    module: users
    steps:
      - name: send_welcome_email
        action: send_welcome_email
        onFailure: skip
`);
    await expect(commandBuild(project.dir, project.config, false)).rejects.toThrow(ExitCalled);
    expect(project.stdout()).toContain('Build completed with errors.');
  });

  it('generates the database schema for the configured provider (sqlite)', async () => {
    expect(project.config.database?.provider).toBe('sqlite');
    await commandBuild(project.dir, project.config, true);
    const dbDir = project.config.database?.outputDir ?? './app/database';
    const sql = await readFile(join(project.dir, dbDir, 'sysmara-orm', 'schema.sql'), 'utf-8');
    expect(sql).toContain('CREATE TABLE');
    expect(sql).not.toContain('UUID');
    expect(sql).not.toContain('TIMESTAMPTZ');
  });

  it('does not report AX501 for a generated zone covered by the manifest', async () => {
    await commandBuild(project.dir, project.config, true);
    const codes = project.json<BuildJson>().diagnostics.diagnostics.map((d) => d.code);
    expect(codes).not.toContain('AX501');
  });

  it('resolves zones against a custom generatedDir', async () => {
    await project.writeSpec('safe-edit-zones.yaml', `safeEditZones:
  - path: src/gen/**
    zone: generated
    description: Generated code
  - path: app/generated/**
    zone: generated
    description: Stale zone with nothing generated in it
`);
    await commandBuild(project.dir, { ...project.config, generatedDir: './src/gen' }, true);
    const out = project.json<BuildJson>();
    expect(out.diagnostics.diagnostics.map((d) => [d.code, d.path])).toEqual([
      ['AX501', 'safeEditZones.app/generated/**'],
    ]);
  });
});
