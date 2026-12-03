import { describe, it, expect } from 'vitest';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import type { SystemSpecs } from '../../src/types/index.js';

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [],
    capabilities: [],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

describe('compileCapabilities', () => {
  it('should produce route handler, test scaffold, and metadata files', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: [],
          input: [{ name: 'email', type: 'string', required: true }],
          output: [{ name: 'id', type: 'string', required: true }],
          policies: [],
          invariants: [],
        },
      ],
    });

    const result = compileCapabilities(specs);
    // route, test scaffold and metadata, then the wiring: per capability, policies, index, handlers, invariants
    expect(result.files).toHaveLength(8);

    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('routes/create-user.ts');
    expect(paths).toContain('tests/create-user.test.ts');
    expect(paths).toContain('metadata/create-user.json');
  });

  it('should generate route handler with correct capability name, description, input/output types', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a new user account',
          module: 'auth',
          entities: [],
          input: [
            { name: 'email', type: 'string', required: true, description: 'User email' },
            { name: 'age', type: 'number', required: false },
          ],
          output: [
            { name: 'id', type: 'string', required: true },
            { name: 'createdAt', type: 'date', required: true },
          ],
          policies: ['admin-only'],
          invariants: ['email-unique'],
        },
      ],
    });

    const result = compileCapabilities(specs);
    const routeFile = result.files.find((f) => f.path.endsWith('create-user.ts') && f.path.startsWith('routes/'));
    expect(routeFile?.path).toBe('routes/create-user.ts');
    expect(routeFile?.zone).toBe('generated');

    const content = routeFile?.content ?? '';
    expect(content).toContain('capability:create-user');
    expect(content).toContain('Creates a new user account');
    expect(content).toContain('Module: auth');
    expect(content).toContain('Policies: admin-only');
    expect(content).toContain('Invariants: email-unique');
    expect(content).toContain('interface CreateUserInput');
    expect(content).toContain('interface CreateUserOutput');
    expect(content).toContain('email: string;');
    expect(content).toContain('age?: number;');
    expect(content).toContain('id: string;');
    expect(content).toContain('createdAt: Date;');
  });

  it('should generate test scaffold with describe block and policy/invariant tests', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: [],
          input: [],
          output: [],
          policies: ['admin-only', 'rate-limit'],
          invariants: ['email-unique'],
        },
      ],
    });

    const result = compileCapabilities(specs);
    const testFile = result.files.find((f) => f.path.endsWith('.test.ts'));
    expect(testFile?.path).toBe('tests/create-user.test.ts');
    expect(testFile?.zone).toBe('editable');

    const content = testFile?.content ?? '';
    expect(content).toContain("describe('create-user'");
    expect(content).toContain("should enforce policy: admin-only");
    expect(content).toContain("should enforce policy: rate-limit");
    expect(content).toContain("should maintain invariant: email-unique");
  });

  it('should generate metadata JSON with correct linkages', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'A user', fields: [], module: 'auth' },
      ],
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: ['User'],
          input: [{ name: 'email', type: 'string', required: true }],
          output: [{ name: 'id', type: 'string', required: true }],
          policies: ['admin-only'],
          invariants: ['email-unique'],
        },
      ],
      policies: [
        {
          name: 'admin-only',
          description: 'Only admins allowed',
          actor: 'admin',
          capabilities: ['create-user'],
          conditions: [],
          effect: 'allow',
        },
      ],
      invariants: [
        {
          name: 'email-unique',
          description: 'Email must be unique',
          entity: 'User',
          rule: 'email is unique across all users',
          severity: 'error',
          enforcement: 'runtime',
        },
      ],
    });

    const result = compileCapabilities(specs);
    const metadataFile = result.files.find((f) => f.path.endsWith('.json'));
    expect(metadataFile?.path).toBe('metadata/create-user.json');

    const metadata = JSON.parse(metadataFile?.content ?? '{}');
    expect(metadata.name).toBe('create-user');
    expect(metadata.module).toBe('auth');
    expect(metadata.entities).toHaveLength(1);
    expect(metadata.entities[0].name).toBe('User');
    expect(metadata.policies).toHaveLength(1);
    expect(metadata.policies[0].name).toBe('admin-only');
    expect(metadata.policies[0].effect).toBe('allow');
    expect(metadata.invariants).toHaveLength(1);
    expect(metadata.invariants[0].name).toBe('email-unique');
    expect(metadata.invariants[0].severity).toBe('error');
    expect(metadata.sideEffects).toEqual([]);
    expect(metadata.idempotent).toBe(false);
  });

  it('should track all generated files with checksums in manifest', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: [],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const result = compileCapabilities(specs);
    expect(result.manifest.files).toHaveLength(8);
    expect(new Date(result.manifest.generatedAt).toISOString()).toBe(result.manifest.generatedAt);
    expect(result.manifest.files.map((f) => f.path)).toEqual([
      'routes/create-user.ts',
      'tests/create-user.test.ts',
      'metadata/create-user.json',
      'wiring/capabilities/create-user.ts',
      'wiring/policies.ts',
      'wiring/index.ts',
      'handlers-index.ts',
      'invariants-index.ts',
    ]);

    for (const entry of result.manifest.files) {
      expect(entry.source).toMatch(/^(capability:create-user|wiring:(policies|index|handlers|invariants))$/);
      expect(entry.checksum).toMatch(/^[a-f0-9]{64}$/); // SHA-256 hex
      expect(typeof entry.regenerable).toBe('boolean');
    }

    // Route handler is generated zone (regenerable), test scaffold is editable (not regenerable)
    const routeEntry = result.manifest.files.find((f) => f.path.startsWith('routes/'));
    expect(routeEntry?.zone).toBe('generated');
    expect(routeEntry?.regenerable).toBe(true);

    const testEntry = result.manifest.files.find((f) => f.path.startsWith('tests/'));
    expect(testEntry?.zone).toBe('editable');
    expect(testEntry?.regenerable).toBe(false);
  });

  it('should produce multiple file sets for multiple capabilities', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: [],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
        {
          name: 'delete-user',
          description: 'Deletes a user',
          module: 'auth',
          entities: [],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const result = compileCapabilities(specs);
    // 4 files per capability * 2 capabilities + 4 shared wiring files = 12
    expect(result.files).toHaveLength(12);
    expect(result.manifest.files).toHaveLength(12);

    const routeFiles = result.files.filter((f) => f.path.startsWith('routes/'));
    expect(routeFiles).toHaveLength(2);
  });

  it('should convert capability names to PascalCase correctly', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user-account',
          description: 'Creates a user account',
          module: 'auth',
          entities: [],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const result = compileCapabilities(specs);
    const routeFile = result.files.find((f) => f.path.startsWith('routes/'));
    expect(routeFile?.content).toContain('export interface CreateUserAccountInput {');
    expect(routeFile?.content).toContain('export interface CreateUserAccountOutput {');
  });

  it('should report diagnostics for undefined entity references', () => {
    const specs = makeSpecs({
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: ['NonExistent'],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const result = compileCapabilities(specs);
    expect(result.diagnostics.map((d) => [d.code, d.severity])).toEqual([['CAP_UNDEFINED_ENTITY', 'error']]);
  });
});
