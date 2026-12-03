import { runDiagnostics } from '../../src/diagnostics/engine.js';
import { checkOrphans } from '../../src/diagnostics/rules/orphans.js';
import {
  formatDiagnosticsTerminal,
  formatDiagnosticsJSON,
} from '../../src/diagnostics/formatter.js';
import type { Diagnostic, SystemSpecs } from '../../src/types/index.js';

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
          // The hyphenated name matches no verb rule, so the operation is declared
          operation: 'create',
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
    expect(ax101[0]?.severity).toBe('error');
    expect(ax101[0]?.message).toContain('User');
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
    expect(ax201[0]?.severity).toBe('error');
    expect(ax201[0]?.message).toContain('NonExistent');
    expect(ax201[0]?.message).toContain('create-user');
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
    expect(ax302[0]?.severity).toBe('error');
    expect(ax302[0]?.message).toContain('Circular');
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
    expect(ax401[0]?.severity).toBe('warning');
    expect(ax401[0]?.message).toContain('OrphanEntity');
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
    expect(ax602[0]?.severity).toBe('error');
    expect(ax602[0]?.message).toContain('auth');
  });

  it('reports an allowed/forbidden dependency overlap once, as AX301', () => {
    const mod = (name: string, allowed: string[], forbidden: string[]) => ({
      name, description: name, entities: [], capabilities: [],
      allowedDependencies: allowed, forbiddenDependencies: forbidden,
    });
    const specs = makeSpecs({ modules: [mod('auth', ['billing'], ['billing']), mod('billing', [], [])] });

    const overlap = runDiagnostics(specs).diagnostics.filter((d) => d.message.includes("'billing'") && d.path?.startsWith('modules.auth'));
    expect(overlap.map((d) => d.code)).toEqual(['AX301']);
    const [ax301] = overlap;
    expect(ax301?.severity).toBe('error');
    expect(ax301?.message).toBe("Module 'auth' lists 'billing' in both allowedDependencies and forbiddenDependencies");
    expect(runDiagnostics(specs).diagnostics.some((d) => d.code === 'AX601')).toBe(false);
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

describe('runDiagnostics custom capabilities (AX703)', () => {
  function cap(name: string, extra: Partial<SystemSpecs['capabilities'][number]> = {}): SystemSpecs['capabilities'][number] {
    return { name, description: name, module: 'content', entities: ['post'], input: [], output: [], policies: [], invariants: [], ...extra };
  }

  it('warns about a capability that matches no verb rule and declares no operation', () => {
    const found = runDiagnostics(makeSpecs({ capabilities: [cap('reset_password')] })).diagnostics.filter((d) => d.code === 'AX703');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.source).toBe('capability:reset_password');
    expect(found[0]?.message).toContain("'reset_password'");
    expect(found[0]?.message).toContain('501');
    expect(found[0]?.suggestion).toContain('operation');
  });

  it('does not warn about inferred operations, declared operations or an explicit custom operation', () => {
    const found = runDiagnostics(makeSpecs({
      capabilities: [
        cap('get_post'),
        cap('show_post', { operation: 'read', route: { method: 'GET', path: '/posts/:id/show' } }),
        cap('rebuild_index', { operation: 'custom' }),
      ],
    })).diagnostics.filter((d) => d.code === 'AX703');
    expect(found).toEqual([]);
  });
});

describe('runDiagnostics record routes without an id parameter (AX704)', () => {
  function cap(name: string, path: string, extra: Partial<SystemSpecs['capabilities'][number]> = {}): SystemSpecs['capabilities'][number] {
    return {
      name, description: name, module: 'content', entities: ['post'], input: [], output: [], policies: [], invariants: [],
      route: { method: 'GET', path }, ...extra,
    };
  }

  it('warns when a record operation route has several parameters and none names the record', () => {
    const found = runDiagnostics(makeSpecs({ capabilities: [cap('get_post', '/orgs/:org/posts/:slug')] })).diagnostics.filter((d) => d.code === 'AX704');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.source).toBe('capability:get_post');
    expect(found[0]?.message).toContain('/orgs/:org/posts/:slug');
    expect(found[0]?.suggestion).toContain(':id');
  });

  it('does not warn for resolvable routes, single parameters or non-record operations', () => {
    const found = runDiagnostics(makeSpecs({
      capabilities: [
        cap('get_post', '/orgs/:org/posts/:id'),
        cap('find_post', '/orgs/:org_id/posts/:post_id'),
        cap('fetch_post', '/p/:slug'),
        cap('list_posts', '/orgs/:org/posts/:tag'),
      ],
    })).diagnostics.filter((d) => d.code === 'AX704');
    expect(found).toEqual([]);
  });
});

describe('runDiagnostics policy evaluability (AX702)', () => {
  type Cap = SystemSpecs['capabilities'][number];
  type Policy = SystemSpecs['policies'][number];
  type Condition = Policy['conditions'][number];

  function cap(name: string, policies: string[], extra: Partial<Cap> = {}): Cap {
    return {
      name,
      description: name,
      module: 'content',
      entities: ['post'],
      input: [],
      output: [],
      policies,
      invariants: [],
      ...extra,
    };
  }

  function policy(name: string, conditions: Condition[], effect: Policy['effect'] = 'allow'): Policy {
    return { name, description: name, actor: 'any', capabilities: [], conditions, effect };
  }

  function ax702(specs: Partial<SystemSpecs>): Diagnostic[] {
    return runDiagnostics(makeSpecs(specs)).diagnostics.filter((d) => d.code === 'AX702');
  }

  it('warns about resource.* on a create capability (no record is loaded)', () => {
    const found = ax702({
      capabilities: [cap('create_post', ['owner_only'])],
      policies: [policy('owner_only', [{ field: 'actor.id', operator: 'is_owner', value: 'resource.author_id' }])],
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.source).toBe('policy:owner_only');
    expect(found[0]?.message).toContain("'resource.author_id'");
    expect(found[0]?.message).toContain("'create_post'");
    expect(found[0]?.message).toContain('create');
    expect(found[0]?.suggestion).toBeDefined();
  });

  it('warns about resource.* on list capabilities but not on custom ones (hand-written handlers)', () => {
    const found = ax702({
      capabilities: [
        cap('list_posts', ['live_only']),
        cap('reindex_post', ['live_only'], { route: { method: 'POST', path: '/posts/:id/reindex' } }),
      ],
      policies: [policy('live_only', [{ field: 'resource.status', operator: 'eq', value: 'live' }])],
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("'list_posts'");
    expect(found[0]?.message).toContain('list operation');
  });

  it('does not check custom capabilities (their handlers are hand-written; see AX703)', () => {
    const found = ax702({
      capabilities: [cap('reindex_post', ['ws'], { route: { method: 'POST', path: '/posts/:id/reindex' } })],
      policies: [policy('ws', [{ field: 'resource.workspace.owner_id', operator: 'eq', value: 'actor.id' }])],
    });
    expect(found).toEqual([]);
  });

  it('warns about relation paths (more than one segment after resource.) on any operation', () => {
    const found = ax702({
      capabilities: [cap('get_post', ['ws_owner', 'two_approvals'])],
      policies: [
        policy('ws_owner', [{ field: 'actor.id', operator: 'is_owner', value: 'resource.workspace.owner_id' }]),
        policy('two_approvals', [{ field: 'resource.approval.count', operator: 'neq', value: '2' }], 'deny'),
      ],
    });
    expect(found).toHaveLength(2);
    expect(found[0]?.message).toContain("'resource.workspace.owner_id'");
    expect(found[0]?.message).toContain('relation');
    expect(found[1]?.message).toContain("'resource.approval.count'");
  });

  it('warns when a record-loading capability has no id source (no :id route, no id input)', () => {
    const found = ax702({
      capabilities: [
        cap('export_post', ['live_only'], {
          operation: 'read',
          route: { method: 'POST', path: '/posts/export' },
          input: [{ name: 'post_id', type: 'string', required: true }],
        }),
        cap('archive_post_by_body', ['live_only'], {
          operation: 'read',
          route: { method: 'POST', path: '/posts/archive' },
          input: [{ name: 'id', type: 'string', required: true }],
        }),
        cap('reindex_post', ['live_only'], { route: { method: 'POST', path: '/posts/:id/reindex' } }),
      ],
      policies: [policy('live_only', [{ field: 'resource.status', operator: 'eq', value: 'live' }])],
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("'export_post'");
    expect(found[0]?.message).toContain("no ':id' parameter");
    expect(found[0]?.suggestion).toContain(':id');
  });

  it('checks reference values and bare is_owner field names', () => {
    const found = ax702({
      capabilities: [cap('get_post', ['a', 'b'])],
      policies: [
        policy('a', [{ field: 'actor.id', operator: 'eq', value: 'resource.author.id' }]),
        policy('b', [{ field: 'actor.id', operator: 'is_owner', value: 'workspace.owner_id' }]),
      ],
    });
    expect(found.map((d) => d.source)).toEqual(['policy:a', 'policy:b']);
    expect(found[1]?.message).toContain("'resource.workspace.owner_id'");
  });

  it('does not warn about own-field resource paths on record operations', () => {
    const found = ax702({
      capabilities: [
        cap('get_post', ['owner']),
        cap('update_post', ['owner']),
        cap('delete_post', ['owner']),
        cap('publish_post', ['owner']),
        cap('tag_post', ['owner'], { entities: ['post', 'tag'] }),
      ],
      policies: [policy('owner', [{ field: 'actor.id', operator: 'is_owner', value: 'author_id' }])],
    });
    expect(found).toEqual([]);
  });

  it('does not warn about non-resource conditions or unused policies', () => {
    const found = ax702({
      capabilities: [cap('create_post', ['admins'])],
      policies: [
        policy('admins', [{ field: 'actor.role', operator: 'eq', value: 'admin' }, { field: 'input.author_id', operator: 'eq', value: 'actor.id' }]),
        policy('unused', [{ field: 'resource.workspace.owner_id', operator: 'eq', value: 'actor.id' }]),
      ],
    });
    expect(found).toEqual([]);
  });
});

describe('runDiagnostics reference, boundary and orphan codes', () => {
  const mod = (name: string, over: Partial<SystemSpecs['modules'][number]> = {}): SystemSpecs['modules'][number] => ({
    name,
    description: name,
    entities: [],
    capabilities: [],
    allowedDependencies: [],
    forbiddenDependencies: [],
    ...over,
  });
  const entity = (name: string, module: string): SystemSpecs['entities'][number] => ({
    name,
    description: name,
    module,
    fields: [{ name: 'id', type: 'string', required: true }],
  });
  const capability = (name: string, over: Partial<SystemSpecs['capabilities'][number]> = {}): SystemSpecs['capabilities'][number] => ({
    name,
    description: name,
    module: 'core',
    entities: [],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...over,
  });
  const codes = (specs: SystemSpecs, code: string): Diagnostic[] => runDiagnostics(specs).diagnostics.filter((d) => d.code === code);

  it('AX202 reports a capability listing an undefined policy', () => {
    const found = codes(
      makeSpecs({ modules: [mod('core', { capabilities: ['get_x'] })], capabilities: [capability('get_x', { policies: ['ghost'] })] }),
      'AX202',
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.message).toContain("'ghost'");
    expect(found[0]?.path).toBe('capabilities.get_x.policies');
  });

  it('AX205 reports an invariant on an undefined entity, and AX404 is not repeated for it', () => {
    const specs = makeSpecs({
      invariants: [{ name: 'positive', description: 'p', entity: 'ghost', rule: 'x > 0', severity: 'error', enforcement: 'runtime' }],
    });
    const ax205 = codes(specs, 'AX205');
    expect(ax205).toHaveLength(1);
    expect(ax205[0]?.severity).toBe('error');
    expect(ax205[0]?.message).toBe("Invariant 'positive' references undefined entity 'ghost'");
    // AX404 (orphans) would describe the same missing entity: AX205 already does
    expect(codes(specs, 'AX404')).toEqual([]);
  });

  it('AX404 is still reported by the orphan check on its own', () => {
    const found = checkOrphans(
      makeSpecs({
        invariants: [{ name: 'positive', description: 'p', entity: 'ghost', rule: 'x > 0', severity: 'error', enforcement: 'runtime' }],
      }),
    ).filter((d) => d.code === 'AX404');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.message).toBe("Invariant 'positive' references non-existent entity 'ghost'");
  });

  it('AX208 reports a module listing an undefined entity', () => {
    const found = codes(makeSpecs({ modules: [mod('core', { entities: ['ghost'] })] }), 'AX208');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.message).toContain("'ghost'");
    expect(found[0]?.path).toBe('modules.core.entities');
  });

  it('AX209 reports a module listing an undefined capability', () => {
    const found = codes(makeSpecs({ modules: [mod('core', { capabilities: ['ghost_cap'] })] }), 'AX209');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.message).toContain("'ghost_cap'");
    expect(found[0]?.path).toBe('modules.core.capabilities');
  });

  it('AX303 reports dependencies on undefined modules (allowed and forbidden lists)', () => {
    const found = codes(
      makeSpecs({ modules: [mod('core', { allowedDependencies: ['nowhere'], forbiddenDependencies: ['elsewhere'] })] }),
      'AX303',
    );
    expect(found.map((d) => d.path)).toEqual(['modules.core.allowedDependencies', 'modules.core.forbiddenDependencies']);
    expect(found.every((d) => d.severity === 'error')).toBe(true);
    expect(found[0]?.message).toBe("Module 'core' depends on undefined module 'nowhere'");
  });

  it('AX304 reports a capability using an entity of a module it may not depend on', () => {
    const specs = makeSpecs({
      modules: [mod('core', { capabilities: ['get_invoice'] }), mod('billing', { entities: ['invoice'] })],
      entities: [entity('invoice', 'billing')],
      capabilities: [capability('get_invoice', { entities: ['invoice'] })],
    });
    const found = codes(specs, 'AX304');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.message).toBe(
      "Capability 'get_invoice' in module 'core' uses entity 'invoice' which is outside its module boundary",
    );
  });

  it('AX304 is not reported when the owning module is an allowed dependency', () => {
    const specs = makeSpecs({
      modules: [mod('core', { capabilities: ['get_invoice'], allowedDependencies: ['billing'] }), mod('billing', { entities: ['invoice'] })],
      entities: [entity('invoice', 'billing')],
      capabilities: [capability('get_invoice', { entities: ['invoice'] })],
    });
    expect(codes(specs, 'AX304')).toEqual([]);
    expect(runDiagnostics(specs).totalErrors).toBe(0);
  });

  it('AX602 reports a module that forbids itself', () => {
    const found = codes(makeSpecs({ modules: [mod('auth', { forbiddenDependencies: ['auth'] })] }), 'AX602');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.path).toBe('modules.auth.forbiddenDependencies');
  });
});
