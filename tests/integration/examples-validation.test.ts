import { describe, it, expect } from 'vitest';
import { parseSpecDirectory, crossValidate } from '../../src/spec/index.js';
import { buildSystemGraph, buildSystemMap } from '../../src/graph/index.js';
import { runDiagnostics } from '../../src/diagnostics/index.js';
import { compileCapabilities } from '../../src/compiler/index.js';
import { enforcePolicies } from '../../src/runtime/policy-enforcement.js';
import { policiesForCapability } from '../../src/model/policy-paths.js';
import { resolveCapability } from '../../src/model/capability-semantics.js';
import { ForbiddenError } from '../../src/runtime/errors.js';
import type { ActorContext, SystemSpecs } from '../../src/types/index.js';
import * as path from 'node:path';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { must } from '../helpers/assert.js';

const EXAMPLES_DIR = path.resolve(import.meta.dirname, '../../examples');

/**
 * Discovers every example project under examples/ (recursively), i.e. every
 * directory that contains a `system/` spec directory. Nested groups such as
 * examples/ai-prompts/* are included.
 */
function discoverExampleProjects(root: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root).sort()) {
    const full = path.join(root, entry);
    if (!statSync(full).isDirectory() || entry === 'system' || entry === 'app') continue;
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (existsSync(path.join(full, 'system'))) {
      found.push(rel);
    } else {
      found.push(...discoverExampleProjects(full, rel));
    }
  }
  return found;
}

const ALL_EXAMPLES = discoverExampleProjects(EXAMPLES_DIR);

describe('all example projects', () => {
  it('discovers top-level and ai-prompts examples', () => {
    expect(ALL_EXAMPLES).toEqual(
      expect.arrayContaining([
        'saas-billing',
        'admin-approvals',
        'content-publishing',
        'ai-prompts/blog-platform',
        'ai-prompts/ecommerce-api',
        'ai-prompts/saas-task-manager',
      ]),
    );
  });

  describe.each(ALL_EXAMPLES)('%s', (name) => {
    it('parses, cross-validates and diagnoses without any error', async () => {
      const result = await loadExampleSpecs(name);
      const parseErrors = result.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => `${d.code}: ${d.message}`);
      expect(parseErrors).toEqual([]);
      const specs = result.specs;
      if (!specs) throw new Error(`no specs parsed for ${name}`);

      const crossErrors = crossValidate(specs)
        .filter((d) => d.severity === 'error')
        .map((d) => `${d.code}: ${d.message}`);
      expect(crossErrors).toEqual([]);

      const report = runDiagnostics(specs);
      const diagErrors = report.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => `${d.code}: ${d.message}`);
      expect(diagErrors).toEqual([]);
      expect(report.totalErrors).toBe(0);
    });

    it('has no policy conditions that can never be evaluated (AX702)', async () => {
      const { specs } = await loadExampleSpecs(name);
      if (!specs) throw new Error(`no specs parsed for ${name}`);
      const unevaluable = runDiagnostics(specs)
        .diagnostics.filter((d) => d.code === 'AX702')
        .map((d) => d.message);
      expect(unevaluable).toEqual([]);
    });

    it('declares an operation for every capability without a verb rule (no AX703)', async () => {
      const { specs } = await loadExampleSpecs(name);
      if (!specs) throw new Error(`no specs parsed for ${name}`);
      const undeclared = runDiagnostics(specs)
        .diagnostics.filter((d) => d.code === 'AX703')
        .map((d) => d.source);
      expect(undeclared).toEqual([]);
    });

    it('builds a graph and compiles capabilities', async () => {
      const { specs } = await loadExampleSpecs(name);
      if (!specs) throw new Error(`no specs parsed for ${name}`);
      const graph = buildSystemGraph(specs);
      expect(graph.nodes.length).toBeGreaterThan(0);
      const output = compileCapabilities(specs);
      expect(output.files.length).toBeGreaterThan(0);
    });
  });
});

async function loadExampleSpecs(exampleName: string) {
  const specDir = path.join(EXAMPLES_DIR, exampleName, 'system');
  const result = await parseSpecDirectory(specDir);
  return result;
}

describe('SaaS Billing example', () => {
  it('parses specs without errors', async () => {
    const result = await loadExampleSpecs('saas-billing');
    const parseErrors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(parseErrors).toHaveLength(0);
    expect(result.specs).not.toBeNull();
  });

  it('has expected entities', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const entityNames = must(specs).entities.map((e) => e.name);
    expect(entityNames).toContain('user');
    expect(entityNames).toContain('workspace');
    expect(entityNames).toContain('subscription');
    expect(entityNames).toContain('invoice');
  });

  it('has expected modules', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const moduleNames = must(specs).modules.map((m) => m.name);
    expect(moduleNames).toContain('users');
    expect(moduleNames).toContain('billing');
  });

  it('parses explicit routes declared on capabilities', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    const cap = specs?.capabilities.find((c) => c.name === 'add_workspace_member');
    expect(cap?.operation).toBe('custom');
    expect(cap?.route).toEqual({ method: 'POST', path: '/workspaces/:id/members' });
  });

  it('builds system graph', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const graph = buildSystemGraph(must(specs));
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it('builds system map', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const map = buildSystemMap(must(specs));
    expect(map.modules.length).toBeGreaterThan(0);
    expect(map.capabilities.length).toBeGreaterThan(0);
  });

  it('compiles capabilities', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const output = compileCapabilities(must(specs));
    expect(output.files.length).toBeGreaterThan(0);
    expect(output.manifest.files.length).toBeGreaterThan(0);
  });

  it('runs diagnostics', async () => {
    const { specs } = await loadExampleSpecs('saas-billing');
    expect(specs).not.toBeNull();
    const report = runDiagnostics(must(specs));
    // May have warnings, but should be usable
    expect(report.totalErrors).toBeDefined();
  });
});

describe('Admin Approvals example', () => {
  it('parses specs without errors', async () => {
    const result = await loadExampleSpecs('admin-approvals');
    const parseErrors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(parseErrors).toHaveLength(0);
    expect(result.specs).not.toBeNull();
  });

  it('has expected entities', async () => {
    const { specs } = await loadExampleSpecs('admin-approvals');
    expect(specs).not.toBeNull();
    const entityNames = must(specs).entities.map((e) => e.name);
    expect(entityNames).toContain('user');
    expect(entityNames).toContain('approval_request');
    expect(entityNames).toContain('audit_log');
  });

  it('has expected modules', async () => {
    const { specs } = await loadExampleSpecs('admin-approvals');
    expect(specs).not.toBeNull();
    const moduleNames = must(specs).modules.map((m) => m.name);
    expect(moduleNames).toContain('identity');
    expect(moduleNames).toContain('approvals');
  });

  it('builds system graph', async () => {
    const { specs } = await loadExampleSpecs('admin-approvals');
    expect(specs).not.toBeNull();
    const graph = buildSystemGraph(must(specs));
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it('compiles capabilities', async () => {
    const { specs } = await loadExampleSpecs('admin-approvals');
    expect(specs).not.toBeNull();
    const output = compileCapabilities(must(specs));
    expect(output.files.length).toBeGreaterThan(0);
  });
});

describe('Content Publishing example', () => {
  it('parses specs without errors', async () => {
    const result = await loadExampleSpecs('content-publishing');
    const parseErrors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(parseErrors).toHaveLength(0);
    expect(result.specs).not.toBeNull();
  });

  it('has expected entities', async () => {
    const { specs } = await loadExampleSpecs('content-publishing');
    expect(specs).not.toBeNull();
    const entityNames = must(specs).entities.map((e) => e.name);
    expect(entityNames).toContain('article');
    expect(entityNames).toContain('author');
    expect(entityNames).toContain('category');
  });

  it('has expected modules', async () => {
    const { specs } = await loadExampleSpecs('content-publishing');
    expect(specs).not.toBeNull();
    const moduleNames = must(specs).modules.map((m) => m.name);
    expect(moduleNames).toContain('content');
  });

  it('builds system graph', async () => {
    const { specs } = await loadExampleSpecs('content-publishing');
    expect(specs).not.toBeNull();
    const graph = buildSystemGraph(must(specs));
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it('compiles capabilities', async () => {
    const { specs } = await loadExampleSpecs('content-publishing');
    expect(specs).not.toBeNull();
    const output = compileCapabilities(must(specs));
    expect(output.files.length).toBeGreaterThan(0);
  });
});

describe('example policies evaluate as intended', () => {
  async function specsOf(name: string): Promise<SystemSpecs> {
    const { specs } = await loadExampleSpecs(name);
    if (!specs) throw new Error(`no specs parsed for ${name}`);
    return specs;
  }

  function enforce(specs: SystemSpecs, capName: string, actor: ActorContext, context: Parameters<typeof enforcePolicies>[2]): void {
    const cap = specs.capabilities.find((c) => c.name === capName);
    if (!cap) throw new Error(`unknown capability ${capName}`);
    enforcePolicies(policiesForCapability(cap, specs), actor, { action: capName, ...context });
  }

  const superAdmin: ActorContext = { id: 'sa', roles: ['super_admin'], attributes: {} };

  it('admin-approvals: super_admin deploys a request with two approvals, not one with fewer', async () => {
    const specs = await specsOf('admin-approvals');
    expect(() => enforce(specs, 'trigger_deployment', superAdmin, { resource: { id: 'r1', approved_step_count: 2 } })).not.toThrow();
    expect(() => enforce(specs, 'trigger_deployment', superAdmin, { resource: { id: 'r1', approved_step_count: 1 } })).toThrow(ForbiddenError);
  });

  it('admin-approvals: a reviewer cannot approve a step of their own request', async () => {
    const specs = await specsOf('admin-approvals');
    const reviewer: ActorContext = { id: 'u1', roles: ['reviewer'], attributes: {} };
    expect(() => enforce(specs, 'approve_step', reviewer, { resource: { id: 's1', requester_id: 'u2' } })).not.toThrow();
    expect(() => enforce(specs, 'approve_step', reviewer, { resource: { id: 's1', requester_id: 'u1' } })).toThrow(ForbiddenError);
  });

  it('saas-billing: a workspace owner manages members of their own workspace only', async () => {
    const specs = await specsOf('saas-billing');
    const owner: ActorContext = { id: 'u1', roles: ['workspace_owner'], attributes: {} };
    expect(() => enforce(specs, 'add_workspace_member', owner, { resource: { id: 'w1', owner_id: 'u1' } })).not.toThrow();
    expect(() => enforce(specs, 'add_workspace_member', owner, { resource: { id: 'w1', owner_id: 'u2' } })).toThrow(ForbiddenError);
    expect(() => enforce(specs, 'transfer_workspace_owner', owner, { resource: { id: 'w1', owner_id: 'u1' } })).not.toThrow();
  });

  it('content-publishing: writers create in their own name and the public lists only published articles', async () => {
    const specs = await specsOf('content-publishing');
    const writer: ActorContext = { id: 'u1', roles: ['writer'], attributes: {} };
    const anon: ActorContext = { id: '', roles: [], attributes: {} };
    expect(() => enforce(specs, 'create_article', writer, { input: { author_id: 'u1' } })).not.toThrow();
    expect(() => enforce(specs, 'create_article', writer, { input: { author_id: 'u2' } })).toThrow(ForbiddenError);
    expect(() => enforce(specs, 'list_articles', anon, { query: { status: 'published' } })).not.toThrow();
    expect(() => enforce(specs, 'list_articles', anon, { query: {} })).toThrow(ForbiddenError);
  });
});

describe('example association routes live under the owning entity', () => {
  it.each([
    ['ai-prompts/blog-platform', 'tag_post', 'POST /posts/:id/tag', 'post', 'post_tag'],
    ['ai-prompts/blog-platform', 'untag_post', 'POST /posts/:id/untag', 'post', 'post_tag'],
    ['ai-prompts/saas-task-manager', 'invite_member', 'POST /workspaces/:id/invite', 'workspace', 'workspace_member'],
  ])('%s %s → %s (owner %s, link %s)', async (example, capName, route, owner, link) => {
    const { specs } = await loadExampleSpecs(example);
    if (!specs) throw new Error(`no specs parsed for ${example}`);
    const cap = specs.capabilities.find((c) => c.name === capName);
    if (!cap) throw new Error(`unknown capability ${capName}`);
    const resolved = resolveCapability(cap, specs);
    expect(`${resolved.route.method} ${resolved.route.path}`).toBe(route);
    expect(resolved.association).toEqual({ owner, link });
  });
});
