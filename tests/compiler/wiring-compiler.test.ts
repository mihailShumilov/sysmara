/**
 * The generated wiring files (app/generated/wiring/, handlers-index.ts) are a
 * byte-stable serialization of buildWiring(specs): importing them yields
 * exactly the data `sysmara start` serves.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { compileWiring, capabilityWiringPath } from '../../src/compiler/wiring-compiler.js';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import { buildWiring } from '../../src/model/wiring.js';
import type { CapabilitySpec, PolicySpec, SystemSpecs } from '../../src/types/index.js';

const CORE_ENTRY = resolve(import.meta.dirname, '../../src/index.ts');

function makeCap(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: name,
    module: 'content',
    entities: ['post'],
    input: [{ name: 'title', type: 'string', required: true }],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makePolicy(name: string): PolicySpec {
  return {
    name,
    description: name,
    actor: 'user',
    capabilities: [],
    conditions: [{ field: 'actor.roles', operator: 'has_role', value: 'editor' }],
    effect: 'allow',
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [{
      name: 'post',
      description: 'post',
      module: 'content',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'title', type: 'string', required: true },
        { name: 'status', type: 'string', required: true },
      ],
    }],
    capabilities: [
      makeCap('create_post', { policies: ['editors', 'gone'] }),
      makeCap('publish_post', { policies: ['editors'] }),
      makeCap('list_posts', { input: [] }),
    ],
    policies: [makePolicy('editors'), makePolicy('admins')],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

function file(specs: SystemSpecs, path: string): string {
  const found = compileWiring(specs).find((f) => f.path === path);
  if (!found) throw new Error(`no ${path}`);
  return found.content;
}

let dir: string | undefined;

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('compileWiring', () => {
  it('emits one file per capability, then the policy table, the index and the handler registry', () => {
    expect(compileWiring(makeSpecs()).map((f) => [f.path, f.source])).toEqual([
      ['wiring/capabilities/create_post.ts', 'capability:create_post'],
      ['wiring/capabilities/publish_post.ts', 'capability:publish_post'],
      ['wiring/capabilities/list_posts.ts', 'capability:list_posts'],
      ['wiring/policies.ts', 'wiring:policies'],
      ['wiring/index.ts', 'wiring:index'],
      ['handlers-index.ts', 'wiring:handlers'],
    ]);
    expect(capabilityWiringPath('x')).toBe('wiring/capabilities/x.ts');
  });

  it('marks every wiring file as generated and regenerable in the manifest', () => {
    const { manifest } = compileCapabilities(makeSpecs());
    const wiring = manifest.files.filter((f) => f.path.startsWith('wiring/') || f.path === 'handlers-index.ts');
    expect(wiring).toHaveLength(6);
    for (const entry of wiring) {
      expect(entry.zone).toBe('generated');
      expect(entry.regenerable).toBe(true);
    }
  });

  it('references declared policies from the policy table and inlines an undeclared one as deny-all', () => {
    const source = file(makeSpecs(), 'wiring/capabilities/create_post.ts');
    expect(source).toContain("import { policies } from '../policies.js';");
    expect(source).toContain('policies["editors"],');
    expect(source).toContain('"description": "Undefined policy \\"gone\\" (fails closed)"');
    expect(source).toContain('"effect": "deny"');
  });

  it('does not import the policy table when no declared policy is used', () => {
    expect(file(makeSpecs(), 'wiring/capabilities/list_posts.ts')).not.toContain('policies.js');
  });

  it('is byte-stable: spec order of policies and entity fields does not change the policy table', () => {
    const specs = makeSpecs();
    const reordered = makeSpecs({ policies: [...specs.policies].reverse() });
    expect(file(reordered, 'wiring/policies.ts')).toBe(file(specs, 'wiring/policies.ts'));
    expect(file(specs, 'wiring/policies.ts').indexOf('"admins"')).toBeLessThan(file(specs, 'wiring/policies.ts').indexOf('"editors"'));
  });

  it('keeps routes in spec order and names imports after their capability', () => {
    const index = file(makeSpecs(), 'wiring/index.ts');
    expect(index).toContain("import { wiring as w_create_post } from './capabilities/create_post.js';");
    const order = ['"create_post"', '"publish_post"', '"list_posts"'].map((n) => index.lastIndexOf(`"capability": ${n}`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('gives colliding sanitized names distinct identifiers', () => {
    const specs = makeSpecs({ capabilities: [makeCap('a-b'), makeCap('a_b')] });
    const handlers = file(specs, 'handlers-index.ts');
    expect(handlers).toContain("import * as h_a_b from '../capabilities/a-b.js';");
    expect(handlers).toContain("import * as h_a_b_2 from '../capabilities/a_b.js';");
  });

  it('round-trips: importing the generated files yields buildWiring(specs)', async () => {
    const specs = makeSpecs();
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
    for (const f of compileWiring(specs)) {
      if (f.path === 'handlers-index.ts') continue;
      const target = join(dir, f.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, f.content.replaceAll("'@sysmara/core'", `'${CORE_ENTRY}'`));
    }
    const generated = (await import(join(dir, 'wiring', 'index.ts'))) as {
      capabilities: Record<string, unknown>;
      routes: unknown[];
      policies: Record<string, unknown>;
      policySpec(name: string): PolicySpec;
    };
    const expected = buildWiring(specs);
    expect(generated.routes).toEqual(expected.routes);
    expect(generated.policies).toEqual(expected.policies);
    expect(generated.capabilities).toEqual(Object.fromEntries(expected.capabilities.map((w) => [w.capability, w])));
    expect(generated.policySpec('editors')).toEqual(expected.policies['editors']);
    expect(generated.policySpec('removed')).toMatchObject({ name: 'removed', effect: 'deny', conditions: [] });
  });
});
