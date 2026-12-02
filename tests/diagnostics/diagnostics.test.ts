import { runDiagnostics } from '../../src/diagnostics/engine.js';
import {
  formatDiagnosticsTerminal,
  formatDiagnosticsJSON,
} from '../../src/diagnostics/formatter.js';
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

describe('runDiagnostics', () => {
  it('should produce no errors for valid specs', () => {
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
          input: [],
          output: [],
          policies: ['admin-only'],
          invariants: ['email-unique'],
        },
      ],
      policies: [
        {
          name: 'admin-only',
          description: 'Only admins',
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
          rule: 'email is unique',
          severity: 'error',
          enforcement: 'runtime',
        },
      ],
      modules: [
        {
          name: 'auth',
          description: 'Auth module',
          entities: ['User'],
          capabilities: ['create-user'],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
      ],
    });

    const report = runDiagnostics(specs);
    expect(report.totalErrors).toBe(0);
    expect(report.totalWarnings).toBe(0);
    expect(report.diagnostics).toHaveLength(0);
  });

  it('should produce AX101 for duplicate entity names', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'First', fields: [], module: 'auth' },
        { name: 'User', description: 'Second', fields: [], module: 'auth' },
      ],
    });

    const report = runDiagnostics(specs);
    const ax101 = report.diagnostics.filter((d) => d.code === 'AX101');
    expect(ax101).toHaveLength(1);
    expect(ax101[0]!.severity).toBe('error');
    expect(ax101[0]!.message).toContain('User');
  });

  it('should produce AX201 for capability referencing undefined entity', () => {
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

    const report = runDiagnostics(specs);
    const ax201 = report.diagnostics.filter((d) => d.code === 'AX201');
    expect(ax201).toHaveLength(1);
    expect(ax201[0]!.severity).toBe('error');
    expect(ax201[0]!.message).toContain('NonExistent');
    expect(ax201[0]!.message).toContain('create-user');
  });

  describe('AX210 flow step compensation', () => {
    function flowSpecs(compensation: string): SystemSpecs {
      return makeSpecs({
        capabilities: [
          {
            name: 'create_order',
            description: 'Creates an order',
            module: 'orders',
            entities: [],
            input: [],
            output: [],
            policies: [],
            invariants: [],
          },
        ],
        flows: [
          {
            name: 'checkout',
            description: 'Checkout',
            trigger: 'create_order',
            module: 'orders',
            steps: [{ name: 'reserve', action: 'create_order', onFailure: 'compensate', compensation }],
          },
        ],
      });
    }

    it('reports an unknown compensation action as an error', () => {
      const ax210 = runDiagnostics(flowSpecs('release_stock')).diagnostics.filter((d) => d.code === 'AX210');
      expect(ax210).toEqual([
        expect.objectContaining({
          severity: 'error',
          message: "Flow 'checkout' step 'reserve' references undefined compensation capability 'release_stock'",
          path: 'flows.checkout.steps.reserve.compensation',
          suggestion: "Define capability 'release_stock' or fix the step compensation reference",
        }),
      ]);
    });

    it('does not report a compensation that names a capability', () => {
      const report = runDiagnostics(flowSpecs('create_order'));
      expect(report.diagnostics.filter((d) => d.code === 'AX210')).toEqual([]);
    });
  });

  it('should produce AX302 for module with circular dependencies', () => {
    const specs = makeSpecs({
      modules: [
        {
          name: 'auth',
          description: 'Auth module',
          entities: [],
          capabilities: [],
          allowedDependencies: ['billing'],
          forbiddenDependencies: [],
        },
        {
          name: 'billing',
          description: 'Billing module',
          entities: [],
          capabilities: [],
          allowedDependencies: ['auth'],
          forbiddenDependencies: [],
        },
      ],
    });

    const report = runDiagnostics(specs);
    const ax302 = report.diagnostics.filter((d) => d.code === 'AX302');
    expect(ax302.length).toBeGreaterThanOrEqual(1);
    expect(ax302[0]!.severity).toBe('error');
    expect(ax302[0]!.message).toContain('Circular');
  });

  it('should produce AX401 for orphan entity not in any module', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'OrphanEntity', description: 'No module', fields: [], module: 'auth' },
      ],
      // No modules defined, so entity is orphaned
    });

    const report = runDiagnostics(specs);
    const ax401 = report.diagnostics.filter((d) => d.code === 'AX401');
    expect(ax401).toHaveLength(1);
    expect(ax401[0]!.severity).toBe('warning');
    expect(ax401[0]!.message).toContain('OrphanEntity');
  });

  it('should produce AX602 for self-referencing module dependency', () => {
    const specs = makeSpecs({
      modules: [
        {
          name: 'auth',
          description: 'Auth module',
          entities: [],
          capabilities: [],
          allowedDependencies: ['auth'],
          forbiddenDependencies: [],
        },
      ],
    });

    const report = runDiagnostics(specs);
    const ax602 = report.diagnostics.filter((d) => d.code === 'AX602');
    expect(ax602.length).toBeGreaterThanOrEqual(1);
    expect(ax602[0]!.severity).toBe('error');
    expect(ax602[0]!.message).toContain('auth');
  });

  it('should have correct error/warning counts', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'User', fields: [], module: 'auth' },
        { name: 'User', description: 'Dup', fields: [], module: 'auth' },
      ],
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: ['Missing'],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const report = runDiagnostics(specs);
    const errors = report.diagnostics.filter((d) => d.severity === 'error');
    const warnings = report.diagnostics.filter((d) => d.severity === 'warning');
    expect(report.totalErrors).toBe(errors.length);
    expect(report.totalWarnings).toBe(warnings.length);
    expect(report.timestamp).toBeDefined();
  });
});

describe('formatDiagnosticsTerminal', () => {
  it('should produce readable terminal output', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'User', fields: [], module: 'auth' },
        { name: 'User', description: 'Dup', fields: [], module: 'auth' },
      ],
    });

    const report = runDiagnostics(specs);
    const output = formatDiagnosticsTerminal(report);

    expect(output).toContain('SYSMARA DIAGNOSTICS');
    expect(output).toContain('ERROR');
    expect(output).toContain('[AX101]');
    expect(output).toContain('Errors:');
    expect(output).toContain('Warnings:');
    expect(output).toContain('source:');
  });
});

describe('formatDiagnosticsJSON', () => {
  it('should produce valid JSON', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'User', fields: [], module: 'auth' },
        { name: 'User', description: 'Dup', fields: [], module: 'auth' },
      ],
    });

    const report = runDiagnostics(specs);
    const jsonStr = formatDiagnosticsJSON(report);
    const parsed = JSON.parse(jsonStr);

    expect(parsed.totalErrors).toBe(report.totalErrors);
    expect(parsed.totalWarnings).toBe(report.totalWarnings);
    expect(parsed.diagnostics).toBeInstanceOf(Array);
    expect(parsed.diagnostics.length).toBe(report.diagnostics.length);
  });
});

describe('runDiagnostics safety checks (AX5xx)', () => {
  const manifest = {
    generatedAt: '2026-01-01T00:00:00.000Z',
    files: [
      { path: 'routes/create_user.ts', source: 'capability:create_user', zone: 'generated' as const, checksum: 'a', regenerable: true },
      { path: 'tests/create_user.test.ts', source: 'capability:create_user', zone: 'editable' as const, checksum: 'b', regenerable: false },
    ],
  };

  function codes(specs: SystemSpecs, generatedDir?: string): Array<[string, string | undefined]> {
    const report = runDiagnostics(specs, manifest, generatedDir === undefined ? {} : { generatedDir });
    return report.diagnostics.filter((d) => d.code.startsWith('AX5')).map((d) => [d.code, d.path]);
  }

  it('does not report AX501 when a generated glob covers manifest files under the default generatedDir', () => {
    expect(codes(makeSpecs({ safeEditZones: [{ path: 'app/generated/**', zone: 'generated' }] }))).toEqual([]);
  });

  it('accepts a ./-prefixed generatedDir and zone path', () => {
    expect(codes(makeSpecs({ safeEditZones: [{ path: './app/generated/routes/*.ts', zone: 'generated' }] }), './app/generated/')).toEqual([]);
  });

  it('reports AX501 when a generated zone matches no manifest file', () => {
    expect(codes(makeSpecs({ safeEditZones: [{ path: 'app/legacy/**', zone: 'generated' }] }))).toEqual([
      ['AX501', 'safeEditZones.app/legacy/**'],
    ]);
  });

  it('resolves manifest paths against a custom generatedDir', () => {
    const specs = makeSpecs({ safeEditZones: [{ path: 'src/gen/**', zone: 'generated' }] });
    expect(codes(specs, 'src/gen')).toEqual([]);
    expect(codes(specs)).toEqual([['AX501', 'safeEditZones.src/gen/**']]);
  });

  it('reports AX502 for an exact path whose zone disagrees with the manifest', () => {
    expect(codes(makeSpecs({ safeEditZones: [{ path: 'app/generated/tests/create_user.test.ts', zone: 'protected' }] }))).toEqual([
      ['AX502', 'safeEditZones.app/generated/tests/create_user.test.ts'],
    ]);
  });

  it('does not report AX502 for a glob covering files with mixed zones', () => {
    expect(codes(makeSpecs({ safeEditZones: [{ path: 'app/generated/**', zone: 'generated' }] }))).toEqual([]);
  });

  it('skips safety checks without a manifest', () => {
    const report = runDiagnostics(makeSpecs({ safeEditZones: [{ path: 'nowhere/**', zone: 'generated' }] }));
    expect(report.diagnostics).toEqual([]);
  });
});

describe('runDiagnostics route checks (AX7xx)', () => {
  function cap(name: string, extra: Partial<SystemSpecs['capabilities'][number]> = {}): SystemSpecs['capabilities'][number] {
    return {
      name,
      description: name,
      module: 'content',
      entities: ['post'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
      ...extra,
    };
  }

  it('AX701 reports two capabilities resolving to the same method and path', () => {
    const report = runDiagnostics(makeSpecs({ capabilities: [cap('get_post'), cap('find_post')] }));
    const ax701 = report.diagnostics.filter((d) => d.code === 'AX701');
    expect(ax701).toHaveLength(1);
    expect(ax701[0]?.severity).toBe('error');
    expect(ax701[0]?.message).toContain('GET /posts/:id');
    expect(ax701[0]?.message).toContain("'get_post'");
    expect(ax701[0]?.message).toContain("'find_post'");
    expect(ax701[0]?.source).toBe('capability:find_post');
  });

  it('AX701 treats differently named path parameters as the same route', () => {
    const report = runDiagnostics(makeSpecs({
      capabilities: [cap('get_post'), cap('show_post', { route: { method: 'GET', path: '/posts/:postId' } })],
    }));
    expect(report.diagnostics.map((d) => d.code)).toContain('AX701');
  });

  it('AX701 reports a capability that shadows a built-in server route', () => {
    const report = runDiagnostics(makeSpecs({
      capabilities: [cap('health_check', { route: { method: 'GET', path: '/health' } })],
    }));
    const ax701 = report.diagnostics.find((d) => d.code === 'AX701');
    expect(ax701?.message).toContain('built-in');
  });

  it('does not report AX701 when an explicit route resolves the collision', () => {
    const report = runDiagnostics(makeSpecs({
      capabilities: [cap('get_post'), cap('find_post', { route: { method: 'GET', path: '/posts/by-slug/:slug' } })],
    }));
    expect(report.diagnostics.map((d) => d.code)).not.toContain('AX701');
  });

  it('does not report AX701 for the same path with different methods', () => {
    const report = runDiagnostics(makeSpecs({ capabilities: [cap('get_post'), cap('update_post'), cap('delete_post')] }));
    expect(report.diagnostics.map((d) => d.code)).not.toContain('AX701');
  });
});
