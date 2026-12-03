import { describe, it, expect } from 'vitest';
import { buildWiring, capabilityWiring } from '../../src/model/wiring.js';
import { resolveCapability } from '../../src/model/capability-semantics.js';
import * as root from '../../src/index.js';
import { must } from '../helpers/assert.js';
import type { CapabilitySpec, PolicySpec, SystemSpecs } from '../../src/types/index.js';

function makeCap(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: name,
    module: 'content',
    entities: ['post'],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makePolicy(name: string, overrides: Partial<PolicySpec> = {}): PolicySpec {
  return {
    name,
    description: name,
    actor: 'user',
    capabilities: [],
    conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'editor' }],
    effect: 'allow',
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'post',
        description: 'post',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'status', type: 'string', required: true },
          { name: 'secret', type: 'string', required: false },
        ],
      },
      {
        name: 'post_tag',
        description: 'link',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'post_id', type: 'string', required: true },
          { name: 'tag', type: 'string', required: false },
        ],
      },
    ],
    capabilities: [
      makeCap('create_post', {
        policies: ['editors', 'ghost_policy'],
        input: [{ name: 'title', type: 'string', required: true }, { name: 'nope', type: 'string', required: false }],
        output: [{ name: 'id', type: 'string', required: true }],
      }),
      makeCap('publish_post'),
      makeCap('tag_post', { entities: ['post', 'post_tag'], input: [{ name: 'tag', type: 'string', required: false }], output: [{ name: 'tag', type: 'string', required: false }] }),
      makeCap('show_post', { operation: 'read', route: { method: 'GET', path: '/p/:slug' } }),
      makeCap('rebuild_index', { entities: [] }),
    ],
    policies: [makePolicy('zeta'), makePolicy('editors'), makePolicy('Alpha')],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

function wiringOf(specs: SystemSpecs, name: string) {
  const found = buildWiring(specs).capabilities.find((w) => w.capability === name);
  if (!found) throw new Error(`no wiring for ${name}`);
  return found;
}

describe('buildWiring', () => {
  it('resolves one wiring per capability and a route table, both in spec order', () => {
    const specs = makeSpecs();
    const wiring = buildWiring(specs);
    expect(wiring.capabilities.map((w) => w.capability)).toEqual(specs.capabilities.map((c) => c.name));
    expect(wiring.routes).toEqual(
      specs.capabilities.map((c) => ({ ...resolveCapability(c, specs).route, capability: c.name })),
    );
  });

  it('lists every declared policy by name in code-point order', () => {
    const { policies } = buildWiring(makeSpecs());
    expect(Object.keys(policies)).toEqual(['Alpha', 'editors', 'zeta']);
    expect(policies['editors']?.name).toBe('editors');
  });

  it('keeps a policy named __proto__ as a plain key', () => {
    const { policies } = buildWiring(makeSpecs({ policies: [makePolicy('__proto__')] }));
    expect(Object.keys(policies)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(policies)).toBe(Object.prototype);
  });

  it('create: plans, defaults, required inputs, projection and fail-closed policies', () => {
    const w = wiringOf(makeSpecs(), 'create_post');
    expect(w).toMatchObject({
      operation: 'create',
      route: { method: 'POST', path: '/posts' },
      idParam: 'id',
      entity: 'post',
      linkEntity: 'post',
      requiredInputs: ['title'],
      createDefaults: { status: 'pending' },
      createPlan: { entity: 'post', writable: ['title'], known: ['id', 'title', 'status', 'secret', 'nope'] },
      outputFields: ['id'],
      transition: null,
    });
    expect(w.policies.map((p) => [p.name, p.effect])).toEqual([['editors', 'allow'], ['ghost_policy', 'deny']]);
    expect(w.policies[1]?.capabilities).toEqual(['create_post']);
  });

  it('transition: field and target value', () => {
    expect(wiringOf(makeSpecs(), 'publish_post').transition).toEqual({ field: 'status', to: 'published' });
  });

  it('associate: owner, link entity, owner key and link-entity projection', () => {
    const w = wiringOf(makeSpecs(), 'tag_post');
    expect(w).toMatchObject({
      operation: 'associate',
      entity: 'post',
      linkEntity: 'post_tag',
      associationPlan: { entity: 'post_tag', owner: 'post', ownerKey: 'post_id', idParam: 'id', writable: ['tag'] },
      outputFields: ['tag'],
    });
  });

  it('explicit route: the id parameter it names', () => {
    expect(wiringOf(makeSpecs(), 'show_post').idParam).toBe('slug');
  });

  it("a capability without entities targets 'unknown'", () => {
    const w = wiringOf(makeSpecs(), 'rebuild_index');
    expect(w.operation).toBe('custom');
    expect(w.entity).toBe('unknown');
    expect(w.createPlan.known).toBeNull();
  });

  it('capabilityWiring alone gives the same result as buildWiring', () => {
    const specs = makeSpecs();
    for (const cap of specs.capabilities) {
      expect(capabilityWiring(cap, specs)).toEqual(wiringOf(specs, cap.name));
    }
  });

  it('is exported from the package root and the runtime', () => {
    expect(root.buildWiring).toBe(buildWiring);
    expect(root.capabilityWiring).toBe(capabilityWiring);
    expect(typeof root.registerWiredHandlers).toBe('function');
    expect(typeof root.createWiredHandler).toBe('function');
  });
});

describe('wiring invariants', () => {
  const inv = (name: string, entity: string, enforcement: 'runtime' | 'compile' | 'both' = 'runtime') => ({
    name, description: name, entity, rule: 'r', severity: 'error' as const, enforcement,
  });
  const specs = makeSpecs({
    invariants: [inv('title_set', 'post'), inv('checked_at_compile', 'post', 'compile'), inv('both_ways', 'post', 'both'), inv('tag_set', 'post_tag')],
    capabilities: [
      makeCap('create_post', { invariants: ['title_set', 'checked_at_compile', 'both_ways', 'tag_set', 'ghost', 'title_set'] }),
      makeCap('tag_post', { entities: ['post', 'post_tag'], invariants: ['title_set', 'tag_set'] }),
    ],
  });

  it('lists the declared runtime invariants of the written entity, once, in declaration order', () => {
    // compile-only, other-entity and undeclared invariants are left out; duplicates count once
    expect(wiringOf(specs, 'create_post').invariants).toEqual(['title_set', 'both_ways']);
  });

  it('associate checks the invariants of the link entity it writes', () => {
    expect(wiringOf(specs, 'tag_post').invariants).toEqual(['tag_set']);
  });

  it('is empty when the specs passed carry no invariants', () => {
    const cap = must(specs.capabilities[0]);
    expect(capabilityWiring(cap, { entities: specs.entities, policies: specs.policies }).invariants).toEqual([]);
  });
});

