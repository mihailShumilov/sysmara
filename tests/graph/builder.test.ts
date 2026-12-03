import { buildSystemGraph } from '../../src/graph/builder.js';
import { scalingRatio, LINEAR_SCALING_BOUND } from '../helpers/scaling.js';
import type { SystemSpecs, RouteSpec } from '../../src/types/index.js';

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

describe('buildSystemGraph', () => {
  it('should produce empty graph from empty specs', () => {
    const graph = buildSystemGraph(makeSpecs());
    expect(graph.nodes).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.version).toBe('0.1.0');
    expect(graph.generatedAt).toBeDefined();
  });

  it('should produce entity node from single entity', () => {
    const specs = makeSpecs({
      entities: [
        {
          name: 'User',
          description: 'A user entity',
          fields: [],
          module: 'auth',
        },
      ],
    });

    const graph = buildSystemGraph(specs);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toEqual({
      id: 'entity:User',
      type: 'entity',
      name: 'User',
      metadata: {},
    });
  });

  it('should produce belongs_to edge when entity is listed in module', () => {
    const specs = makeSpecs({
      entities: [
        {
          name: 'User',
          description: 'A user entity',
          fields: [],
          module: 'auth',
        },
      ],
      modules: [
        {
          name: 'auth',
          description: 'Auth module',
          entities: ['User'],
          capabilities: [],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
      ],
    });

    const graph = buildSystemGraph(specs);
    const belongsToEdges = graph.edges.filter((e) => e.type === 'belongs_to');
    expect(belongsToEdges).toHaveLength(1);
    expect(belongsToEdges[0]).toEqual({
      source: 'entity:User',
      target: 'module:auth',
      type: 'belongs_to',
    });
  });

  it('should produce uses_entity edges for capability entities', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'User', description: 'User', fields: [], module: 'auth' },
        { name: 'Session', description: 'Session', fields: [], module: 'auth' },
      ],
      capabilities: [
        {
          name: 'create-user',
          description: 'Creates a user',
          module: 'auth',
          entities: ['User', 'Session'],
          input: [],
          output: [],
          policies: [],
          invariants: [],
        },
      ],
    });

    const graph = buildSystemGraph(specs);
    const usesEdges = graph.edges.filter((e) => e.type === 'uses_entity');
    expect(usesEdges).toHaveLength(2);
    expect(usesEdges).toContainEqual({
      source: 'capability:create-user',
      target: 'entity:User',
      type: 'uses_entity',
    });
    expect(usesEdges).toContainEqual({
      source: 'capability:create-user',
      target: 'entity:Session',
      type: 'uses_entity',
    });
  });

  it('should produce governed_by edges for policies that list capabilities', () => {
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
    });

    const graph = buildSystemGraph(specs);
    const governedEdges = graph.edges.filter((e) => e.type === 'governed_by');
    expect(governedEdges).toHaveLength(1);
    expect(governedEdges[0]).toEqual({
      source: 'capability:create-user',
      target: 'policy:admin-only',
      type: 'governed_by',
    });
  });

  it('should produce depends_on edges for module dependencies', () => {
    const specs = makeSpecs({
      modules: [
        {
          name: 'billing',
          description: 'Billing module',
          entities: [],
          capabilities: [],
          allowedDependencies: ['auth'],
          forbiddenDependencies: [],
        },
        {
          name: 'auth',
          description: 'Auth module',
          entities: [],
          capabilities: [],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
      ],
    });

    const graph = buildSystemGraph(specs);
    const dependsEdges = graph.edges.filter((e) => e.type === 'depends_on');
    expect(dependsEdges).toHaveLength(1);
    expect(dependsEdges[0]).toEqual({
      source: 'module:billing',
      target: 'module:auth',
      type: 'depends_on',
    });
  });

  it('should produce deterministically ordered nodes and edges', () => {
    const specs = makeSpecs({
      entities: [
        { name: 'Zebra', description: 'Z', fields: [], module: 'zoo' },
        { name: 'Apple', description: 'A', fields: [], module: 'food' },
      ],
      modules: [
        {
          name: 'zoo',
          description: 'Zoo',
          entities: ['Zebra'],
          capabilities: [],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
        {
          name: 'food',
          description: 'Food',
          entities: ['Apple'],
          capabilities: [],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
      ],
    });

    const graph1 = buildSystemGraph(specs);
    const graph2 = buildSystemGraph(specs);

    // Nodes should be sorted by id
    expect(graph1.nodes.map((n) => n.id)).toEqual(graph2.nodes.map((n) => n.id));
    expect(graph1.nodes[0]?.id).toBe('entity:Apple');
    expect(graph1.nodes[1]?.id).toBe('entity:Zebra');

    // Edges should be sorted by source, then target, then type
    expect(graph1.edges.map((e) => `${e.source}->${e.target}`)).toEqual(
      graph2.edges.map((e) => `${e.source}->${e.target}`),
    );
  });

  it('should produce route nodes and exposes edges from route specs', () => {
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

    const routes: RouteSpec[] = [
      {
        method: 'POST',
        path: '/users',
        capability: 'create-user',
        description: 'Create a user',
      },
    ];

    const graph = buildSystemGraph(specs, routes);

    // Route node
    const routeNodes = graph.nodes.filter((n) => n.type === 'route');
    expect(routeNodes).toHaveLength(1);
    expect(routeNodes[0]).toEqual({
      id: 'route:POST:/users',
      type: 'route',
      name: 'POST:/users',
      metadata: {
        method: 'POST',
        path: '/users',
        capability: 'create-user',
        description: 'Create a user',
      },
    });

    // Exposes edge
    const exposesEdges = graph.edges.filter((e) => e.type === 'exposes');
    expect(exposesEdges).toHaveLength(1);
    expect(exposesEdges[0]).toEqual({
      source: 'route:POST:/users',
      target: 'capability:create-user',
      type: 'exposes',
    });
  });

  it('should produce file nodes for each capability', () => {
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

    const graph = buildSystemGraph(specs);
    const fileNodes = graph.nodes.filter((n) => n.type === 'file');
    expect(fileNodes).toHaveLength(3);
    expect(fileNodes.map((n) => n.name).sort()).toEqual([
      'app/generated/metadata/create-user.json',
      'app/generated/routes/create-user.ts',
      'app/generated/tests/create-user.test.ts',
    ]);
    // Each file node should carry capability and module metadata
    for (const node of fileNodes) {
      expect(node.metadata).toEqual({ capability: 'create-user', module: 'auth' });
    }
  });

  it('should produce owns edges from module to its capability files', () => {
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
      modules: [
        {
          name: 'auth',
          description: 'Auth module',
          entities: [],
          capabilities: ['create-user'],
          allowedDependencies: [],
          forbiddenDependencies: [],
        },
      ],
    });

    const graph = buildSystemGraph(specs);
    const ownsEdges = graph.edges.filter((e) => e.type === 'owns');
    expect(ownsEdges).toHaveLength(3);
    for (const edge of ownsEdges) {
      expect(edge.source).toBe('module:auth');
      expect(edge.target).toMatch(/^file:app\/generated\//);
    }
  });

  describe('protects edges', () => {
    const cap = (name: string, invariants: string[]) => ({
      name,
      description: '',
      module: 'm',
      entities: [],
      input: [],
      output: [],
      policies: [],
      invariants,
    });
    const inv = (name: string) => ({
      name,
      description: '',
      entity: 'E',
      rule: 'r',
      severity: 'error' as const,
      enforcement: 'runtime' as const,
    });

    it('links each invariant to every capability that references it, once per capability', () => {
      const graph = buildSystemGraph(
        makeSpecs({
          invariants: [inv('a'), inv('b'), inv('unused')],
          capabilities: [cap('c1', ['a', 'b']), cap('c2', ['a', 'a']), cap('c3', ['missing'])],
        }),
      );
      const protects = graph.edges
        .filter((e) => e.type === 'protects')
        .map((e) => `${e.source}->${e.target}`);
      expect(protects).toEqual([
        'invariant:a->capability:c1',
        'invariant:a->capability:c2',
        'invariant:b->capability:c1',
      ]);
    });

    it('stays linear in the number of invariants and capabilities', () => {
      // Regression guard for the former invariants x capabilities scan: compare
      // t(4n) with t(n) rather than an absolute time (see tests/helpers/scaling).
      const specsOf = (n: number): ReturnType<typeof makeSpecs> =>
        makeSpecs({
          invariants: Array.from({ length: n }, (_, i) => inv(`inv${i}`)),
          capabilities: Array.from({ length: n }, (_, i) => cap(`cap${i}`, [`inv${i}`])),
        });
      expect(buildSystemGraph(specsOf(1000)).edges.filter((e) => e.type === 'protects')).toHaveLength(1000);
      const ratio = scalingRatio((n) => {
        const specs = specsOf(n);
        return () => buildSystemGraph(specs);
      }, 3000);
      expect(ratio).toBeLessThan(LINEAR_SCALING_BOUND);
    });
  });
});

describe('capability node semantics', () => {
  const cap = (name: string, over: Partial<SystemSpecs['capabilities'][number]> = {}): SystemSpecs['capabilities'][number] => ({
    name, description: name, module: 'content', entities: ['post'], input: [], output: [], policies: [], invariants: [], ...over,
  });
  const specs = makeSpecs({
    entities: [
      { name: 'post', description: 'p', module: 'content', fields: [{ name: 'id', type: 'string', required: true }] },
      { name: 'tag', description: 't', module: 'content', fields: [{ name: 'id', type: 'string', required: true }] },
      { name: 'post_tag', description: 'j', module: 'content', fields: [{ name: 'post_id', type: 'string', required: true }, { name: 'tag_id', type: 'string', required: true }] },
    ],
    capabilities: [
      cap('create_post'),
      cap('show_post', { operation: 'read', route: { method: 'GET', path: '/p/:slug' } }),
      cap('publish_post'),
      cap('tag_post', { entities: ['tag', 'post_tag', 'post'] }),
    ],
  });
  const metadataOf = (name: string): Record<string, unknown> | undefined =>
    buildSystemGraph(specs).nodes.find((n) => n.id === `capability:${name}`)?.metadata;

  it('records the resolved operation, route and origin of an inferred capability', () => {
    expect(metadataOf('create_post')).toEqual({
      module: 'content',
      operation: 'create',
      method: 'POST',
      path: '/posts',
      idParam: null,
      transition: null,
      association: null,
      origin: { operation: 'inferred', route: 'inferred', transition: 'inferred' },
    });
  });

  it('records explicit routes with their id parameter and per-field origin', () => {
    expect(metadataOf('show_post')).toMatchObject({
      operation: 'read', method: 'GET', path: '/p/:slug', idParam: 'slug',
      origin: { operation: 'spec', route: 'spec', transition: 'inferred' },
    });
  });

  it('records transitions and associations', () => {
    expect(metadataOf('publish_post')).toMatchObject({
      operation: 'transition', method: 'PATCH', path: '/posts/:id/publish', idParam: 'id', transition: { field: 'status', to: 'published' },
    });
    expect(metadataOf('tag_post')).toMatchObject({
      operation: 'associate', path: '/posts/:id/tag', association: { owner: 'post', link: 'post_tag' },
    });
  });

  it('keeps node ids and edges unchanged and is deterministic', () => {
    const first = buildSystemGraph(specs);
    const second = buildSystemGraph(specs);
    expect(JSON.stringify({ ...first, generatedAt: '' })).toBe(JSON.stringify({ ...second, generatedAt: '' }));
    expect(first.nodes.filter((n) => n.type === 'capability').map((n) => n.id)).toEqual([
      'capability:create_post', 'capability:publish_post', 'capability:show_post', 'capability:tag_post',
    ]);
  });
});
