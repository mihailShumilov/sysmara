import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFile, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { commandValidate } from '../../../src/cli/commands/validate.js';
import { commandGraph } from '../../../src/cli/commands/graph.js';
import { commandCompile } from '../../../src/cli/commands/compile.js';
import { commandDoctor } from '../../../src/cli/commands/doctor.js';
import { commandCheckBoundaries } from '../../../src/cli/commands/check.js';
import { commandImpact } from '../../../src/cli/commands/impact.js';
import { commandExplain } from '../../../src/cli/commands/explain.js';
import { commandScaffold } from '../../../src/cli/commands/scaffold.js';
import { createTestProject, ExitCalled } from './test-project.js';
import type { TestProject } from './test-project.js';

let project: TestProject;

beforeEach(async () => {
  project = await createTestProject();
});

afterEach(async () => {
  await project.cleanup();
});

const BROKEN_YAML = 'capabilities:\n  - name: [unterminated\n';

/** A capability that references an entity which does not exist. */
const DANGLING_CAPABILITY = `capabilities:
  - name: create_user
    description: Creates a user
    module: users
    entities: [ghost]
    input: []
    output: []
    policies: []
    invariants: []
`;

/** A flow whose second step action is not a capability. */
const UNKNOWN_STEP_FLOW = `flows:
  - name: user_registration
    description: Registration
    trigger: create_user
    module: users
    steps:
      - name: create_account
        action: create_user
        onFailure: abort
      - name: send_welcome_email
        action: send_welcome_email
        onFailure: skip
`;

/** Two modules that depend on each other. */
const CYCLIC_MODULES = `modules:
  - name: users
    description: Users
    entities: [user]
    capabilities: [create_user, get_user]
    allowedDependencies: [billing]
    forbiddenDependencies: []
  - name: billing
    description: Billing
    entities: []
    capabilities: []
    allowedDependencies: [users]
    forbiddenDependencies: []
`;

describe('commandValidate --json', () => {
  it('reports the init project as valid with no issues', async () => {
    await commandValidate(project.dir, project.config, true);
    const out = project.json<{ valid: boolean; errors: number; warnings: number; diagnostics: Array<{ code: string }>; specs: Record<string, number> }>();
    expect(out.valid).toBe(true);
    expect(out.errors).toBe(0);
    expect(out.warnings).toBe(0);
    expect(out.diagnostics).toEqual([]);
    expect(out.specs).toEqual({ entities: 1, capabilities: 2, policies: 1, invariants: 1, modules: 1, flows: 1 });
  });

  it('exits 1 and reports parse errors for invalid YAML', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandValidate(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const out = project.json<{ valid: boolean; parseErrors: Array<{ code: string; severity: string }> }>();
    expect(out.valid).toBe(false);
    expect(out.parseErrors[0]?.code).toBe('SPEC_YAML_PARSE_ERROR');
  });

  it('exits 1 when a capability references an unknown entity', async () => {
    await project.writeSpec('capabilities.yaml', DANGLING_CAPABILITY);
    await expect(commandValidate(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<{ valid: boolean; errors: number; diagnostics: Array<{ severity: string; message: string }> }>();
    expect(out.valid).toBe(false);
    expect(out.errors).toBeGreaterThan(0);
    expect(out.diagnostics.some((d) => d.severity === 'error' && d.message.includes('ghost'))).toBe(true);
  });
});

describe('commandGraph --json', () => {
  it('writes the system graph and map and reports their sizes', async () => {
    await commandGraph(project.dir, project.config, true);
    expect(project.json()).toEqual({
      success: true,
      graph: { nodes: 13, edges: 15, file: '.framework/system-graph.json' },
      map: { modules: 1, capabilities: 2, file: '.framework/system-map.json' },
    });
    const graph = JSON.parse(await readFile(join(project.dir, '.framework', 'system-graph.json'), 'utf-8')) as { nodes: Array<{ id: string }> };
    expect(graph.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['entity:user', 'capability:create_user', 'module:users']));
  });

  it('exits 1 with diagnostics when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandGraph(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.json<{ success: boolean }>().success).toBe(false);
  });
});

describe('commandCompile --json', () => {
  it('generates route, test and metadata files per capability', async () => {
    await commandCompile(project.dir, project.config, true);
    const out = project.json<{ success: boolean; files: string[]; diagnostics: unknown[]; manifest: { files: unknown[] } }>();
    expect(out.success).toBe(true);
    expect(out.files).toEqual([
      'routes/create_user.ts',
      'tests/create_user.test.ts',
      'metadata/create_user.json',
      'routes/get_user.ts',
      'tests/get_user.test.ts',
      'metadata/get_user.json',
      'wiring/capabilities/create_user.ts',
      'wiring/capabilities/get_user.ts',
      'wiring/policies.ts',
      'wiring/index.ts',
      'handlers-index.ts',
      'invariants-index.ts',
    ]);
    expect(out.diagnostics).toEqual([]);
    expect(out.manifest.files).toHaveLength(12);
  });

  it('writes the generated files and manifest to disk', async () => {
    await commandCompile(project.dir, project.config, true);
    await expect(access(join(project.dir, 'app', 'generated', 'routes', 'create_user.ts'))).resolves.toBeUndefined();
    const manifest = JSON.parse(await readFile(join(project.dir, '.framework', 'generated-manifest.json'), 'utf-8')) as { files: unknown[] };
    expect(manifest.files).toHaveLength(12);
    await expect(access(join(project.dir, 'app', 'generated', 'wiring', 'capabilities', 'get_user.ts'))).resolves.toBeUndefined();
    await expect(access(join(project.dir, 'app', 'generated', 'handlers-index.ts'))).resolves.toBeUndefined();
  });

  it('exits 1 with diagnostics when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandCompile(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.json<{ success: boolean }>().success).toBe(false);
  });
});

describe('commandDoctor --json', () => {
  type DoctorOut = { healthy: boolean; sections: Array<{ name: string; status: string; message: string; details: string[] }> };

  it('reports a project whose flow step action is not a capability as unhealthy (AX207)', async () => {
    await project.writeSpec('flows.yaml', UNKNOWN_STEP_FLOW);
    await expect(commandDoctor(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<DoctorOut>();
    expect(out.healthy).toBe(false);
    expect(out.sections.map((s) => [s.name, s.status])).toEqual([
      ['Configuration', 'pass'],
      ['Spec Directory', 'pass'],
      ['Spec Parsing', 'pass'],
      ['Cross-Validation', 'fail'],
      ['Module Boundaries', 'pass'],
      ['Invariant Specs', 'pass'],
      ['Diagnostics', 'fail'],
      ['Orphan Detection', 'pass'],
      ['Module Cycles', 'pass'],
      ['Scaffold Stamps', 'pass'],
    ]);
    expect(out.sections[6]?.details).toEqual([
      "[ERROR] Flow 'user_registration' step 'send_welcome_email' references undefined capability/action 'send_welcome_email'",
    ]);
  });

  it('reports a freshly initialised project as healthy', async () => {
    await commandDoctor(project.dir, project.config, true);
    expect(project.json<DoctorOut>().healthy).toBe(true);
  });

  it('stops after the spec directory check when it is missing', async () => {
    await rm(join(project.dir, 'system'), { recursive: true });
    await expect(commandDoctor(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const out = project.json<DoctorOut>();
    expect(out.sections.map((s) => [s.name, s.status])).toEqual([
      ['Configuration', 'pass'],
      ['Spec Directory', 'fail'],
    ]);
  });

  it('fails the configuration check when sysmara.config.yaml is missing', async () => {
    await rm(join(project.dir, 'sysmara.config.yaml'));
    await expect(commandDoctor(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.json<DoctorOut>().sections[0]).toEqual({
      name: 'Configuration',
      status: 'fail',
      message: 'sysmara.config.yaml not found',
      details: ['Run "sysmara init" to create a project'],
    });
  });

  it('fails spec parsing for invalid YAML', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandDoctor(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const parsing = project.json<DoctorOut>().sections.find((s) => s.name === 'Spec Parsing');
    expect(parsing?.status).toBe('fail');
    expect(parsing?.message).toBe('Failed to parse specs');
  });

  it('reports module cycles', async () => {
    await project.writeSpec('modules.yaml', CYCLIC_MODULES);
    await expect(commandDoctor(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    const cycles = project.json<DoctorOut>().sections.find((s) => s.name === 'Module Cycles');
    expect(cycles?.status).toBe('fail');
    expect(cycles?.details[0]).toMatch(/^Cycle: (users -> billing -> users|billing -> users -> billing)$/);
  });
});

describe('commandCheckBoundaries --json', () => {
  it('reports valid boundaries for the init project', async () => {
    await commandCheckBoundaries(project.dir, project.config, true);
    expect(project.json()).toEqual({
      valid: true,
      errors: 0,
      warnings: 0,
      cycles: 0,
      moduleBoundaries: [],
      capabilityBoundaries: [],
      moduleCycles: [],
    });
  });

  it('exits 1 and lists the cycle when modules depend on each other', async () => {
    await project.writeSpec('modules.yaml', CYCLIC_MODULES);
    await expect(commandCheckBoundaries(project.dir, project.config, true)).rejects.toThrow('process.exit(1)');
    const out = project.json<{ valid: boolean; cycles: number; moduleCycles: string[][] }>();
    expect(out.valid).toBe(false);
    expect(out.cycles).toBe(1);
    expect(out.moduleCycles[0]).toEqual(expect.arrayContaining(['users', 'billing']));
  });

  it('exits 1 when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandCheckBoundaries(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
  });
});

describe('commandImpact --json', () => {
  it('reports the impact surface of entity:user', async () => {
    await commandImpact(project.dir, 'entity', 'user', project.config, true);
    const out = project.json<Record<string, unknown>>();
    expect(out).toMatchObject({
      target: 'entity:user',
      targetType: 'entity',
      affectedModules: ['users'],
      affectedInvariants: ['email_must_be_unique'],
      affectedPolicies: ['user_creation_policy'],
      affectedCapabilities: ['create_user', 'get_user'],
      affectedFlows: ['user_registration'],
    });
  });

  it('exits 1 for an unknown target type', async () => {
    await expect(commandImpact(project.dir, 'table', 'user', project.config, true)).rejects.toThrow(ExitCalled);
  });

  it('exits 1 for a target missing from the graph', async () => {
    await expect(commandImpact(project.dir, 'entity', 'ghost', project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.stdout()).toContain('Available entity targets:\n  - user');
  });

  it('exits 1 when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandImpact(project.dir, 'entity', 'user', project.config, true)).rejects.toThrow(ExitCalled);
  });
});

describe('commandExplain --json', () => {
  it('explains a capability with resolved policies, invariants and owner module', async () => {
    await commandExplain(project.dir, 'capability', 'create_user', project.config, true);
    expect(project.json()).toMatchObject({
      name: 'create_user',
      module: 'users',
      entities: ['user'],
      policies: [{ name: 'user_creation_policy', effect: 'allow' }],
      invariants: [{ name: 'email_must_be_unique', severity: 'error' }],
      ownerModule: { name: 'users', owner: 'core-team' },
      operation: 'create',
      route: { method: 'POST', path: '/users' },
      semanticsOrigin: { operation: 'inferred', route: 'inferred', transition: 'inferred' },
    });
  });

  it('shows the resolved operation and route in terminal output', async () => {
    await commandExplain(project.dir, 'capability', 'create_user', project.config, false);
    expect(project.stdout()).toContain('Operation:    create (inferred)');
    expect(project.stdout()).toContain('Route:        POST /users (inferred)');
  });

  it('explains an invariant', async () => {
    await commandExplain(project.dir, 'invariant', 'email_must_be_unique', project.config, true);
    expect(project.json()).toMatchObject({ name: 'email_must_be_unique', entity: 'user', severity: 'error' });
  });

  it('explains a module', async () => {
    await commandExplain(project.dir, 'module', 'users', project.config, true);
    expect(project.json()).toMatchObject({ name: 'users' });
  });

  it.each(['capability', 'invariant', 'module'])('exits 1 and lists alternatives for an unknown %s', async (type) => {
    await expect(commandExplain(project.dir, type, 'ghost', project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.stdout()).toMatch(/Available \w+: \w+/);
  });

  it('exits 1 for an unknown type', async () => {
    await expect(commandExplain(project.dir, 'table', 'user', project.config, true)).rejects.toThrow(ExitCalled);
  });

  it('exits 1 when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandExplain(project.dir, 'capability', 'create_user', project.config, true)).rejects.toThrow(ExitCalled);
  });
});

describe('commandScaffold --json', () => {
  const ALL_FILES = [
    'entities/user.ts',
    'capabilities/create_user.ts',
    'capabilities/get_user.ts',
    'policies/user_creation_policy.ts',
    'invariants/email_must_be_unique.ts',
    'services/users.ts',
  ];

  it('writes a stub for every spec on first run', async () => {
    const result = await commandScaffold(project.dir, project.config, true);
    expect(result).toEqual({ written: ALL_FILES, skipped: [] });
    expect(project.json()).toEqual({ success: true, written: ALL_FILES, skipped: [] });
  });

  it('never overwrites existing files on a second run', async () => {
    await commandScaffold(project.dir, project.config, true);
    project.clearOutput();
    expect(await commandScaffold(project.dir, project.config, true)).toEqual({ written: [], skipped: ALL_FILES });
  });

  it('re-creates only the missing file', async () => {
    await commandScaffold(project.dir, project.config, true);
    await rm(join(project.dir, 'app', 'capabilities', 'get_user.ts'));
    project.clearOutput();
    const result = await commandScaffold(project.dir, project.config, true);
    expect(result.written).toEqual(['capabilities/get_user.ts']);
  });

  it('writes stub-mode (not implement-mode) capability handlers', async () => {
    await commandScaffold(project.dir, project.config, true);
    const content = await readFile(join(project.dir, 'app', 'capabilities', 'create_user.ts'), 'utf-8');
    expect(content).toContain("throw new Error('Not implemented: create_user');");
  });

  it('exits 1 when specs do not parse', async () => {
    await project.writeSpec('capabilities.yaml', BROKEN_YAML);
    await expect(commandScaffold(project.dir, project.config, true)).rejects.toThrow(ExitCalled);
    expect(project.json<{ success: boolean }>().success).toBe(false);
  });
});
