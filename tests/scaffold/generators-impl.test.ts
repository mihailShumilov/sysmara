import {
  generateEntityImpl,
  generateCapabilityImpl,
  generatePolicyImpl,
  generateInvariantImpl,
  generateServiceImpl,
} from '../../src/scaffold/generators-impl.js';
import type { CapabilitySpec, HandlerContext, SystemSpecs } from '../../src/types/index.js';
import { ValidationError } from '../../src/runtime/errors.js';
import { capabilityWiring } from '../../src/model/wiring.js';
import { writeGeneratedApp } from '../helpers/generated-app.js';
import { must } from '../helpers/assert.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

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

describe('generateEntityImpl', () => {
  it('generates type-checked validation with constraint logic', () => {
    const entity = {
      name: 'user',
      description: 'A user',
      module: 'auth',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'email', type: 'string', required: true },
        { name: 'role', type: 'string', required: true, constraints: [{ type: 'enum' as const, value: ['admin', 'member'] }] },
        { name: 'age', type: 'number', required: false },
      ],
    };

    const content = generateEntityImpl(entity);
    expect(content).toContain('export interface User');
    expect(content).toContain("typeof obj.email !== 'string'");
    expect(content).toContain("'admin', 'member'");
    expect(content).not.toContain('TODO');
  });
});

describe('generateCapabilityImpl', () => {
  it('create handlers read defaults, the write plan and required inputs from the wiring, never inline', () => {
    const specs = makeSpecs({
      entities: [{
        name: 'user', description: 'u', module: 'auth',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'email', type: 'string', required: true },
          { name: 'role', type: 'string', required: true },
          { name: 'bio', type: 'string', required: false },
        ],
      }],
    });
    const cap = {
      name: 'create_user', description: 'Creates a user', module: 'auth', entities: ['user'],
      input: [{ name: 'email', type: 'string', required: true }, { name: 'role', type: 'string', required: false }],
      output: [], policies: [], invariants: [],
    };
    const content = generateCapabilityImpl(cap, specs);
    expect(content).toContain('const data = { ...wiring.createDefaults, ...pickWritableInput(input, wiring.createPlan) };');
    expect(content).toContain('repo.create(data as unknown as Partial<User>)');
    expect(content).toContain('validateRequiredInputs(wiring.requiredInputs, input);');
    expect(content).toMatch(/import \{ [^}]*validateRequiredInputs[^}]* \} from '@sysmara\/core';/);
    // the check runs before the defaults are merged
    expect(content.indexOf('validateRequiredInputs(')).toBeLessThan(content.indexOf('const data = { ...wiring.createDefaults'));
    // no spec data is frozen into the editable file
    expect(content).not.toMatch(/"role"|"email"|'user'/);
    // the wiring holds it: the role default, never a default for the required email input
    const wiring = capabilityWiring(cap, specs);
    expect(wiring.createDefaults).toEqual({ role: 'user' });
    expect(wiring.requiredInputs).toEqual(['email']);
    expect(wiring.createPlan).toEqual({ entity: 'user', writable: ['email', 'role'], known: ['id', 'email', 'role', 'bio'], types: { email: 'string', role: 'string' } });
  });

  it('create handlers check required inputs even when none are declared yet (a later one takes effect)', () => {
    const cap = {
      name: 'create_note', description: 'Creates a note', module: 'notes', entities: ['note'],
      input: [{ name: 'text', type: 'string', required: false }],
      output: [], policies: [], invariants: [],
    };
    const content = generateCapabilityImpl(cap, makeSpecs());
    expect(content).toContain('validateRequiredInputs(wiring.requiredInputs, input);');
    expect(capabilityWiring(cap, makeSpecs()).requiredInputs).toEqual([]);
  });

  it('generates ORM-based create handler for create_ capability', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'create_user',
      description: 'Creates a user',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: ['admin_policy'],
      invariants: ['email_unique'],
    };

    const content = generateCapabilityImpl(cap, specs);
    expect(content).toContain('SysmaraORM');
    expect(content).toContain('repo.create');
    // Policies come from the wiring, so policies added to the capability later are enforced too
    expect(content).not.toContain('../policies/');
    expect(content).toContain('enforcePolicies(wiring.policies, ctx.actor, policyContextFor(ctx));');
    // Invariants are checked by name through the generated registry, before the write
    expect(content).toContain("import { checkInvariants } from '../generated/invariants-index.js';");
    expect(content).toContain('checkInvariants(wiring.invariants, data);');
    expect(content.indexOf('checkInvariants(wiring.invariants, data);')).toBeLessThan(content.indexOf('repo.create('));
    expect(content).not.toContain('validateEmailUnique');
    expect(content).not.toContain('throw new Error(\'Not implemented');
  });

  it('generates findById for get_ capability', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'get_user',
      description: 'Gets a user',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
    };

    const content = generateCapabilityImpl(cap, specs);
    expect(content).toContain('repo.findById');
  });

  it('generates findMany for list_ capability', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'list_users',
      description: 'Lists users',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
    };

    const content = generateCapabilityImpl(cap, specs);
    expect(content).toContain('repo.findMany');
  });

  it('parses list queries (filters, pagination, ordering) with the runtime parser', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'list_users',
      description: 'Lists users',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
    };

    const content = generateCapabilityImpl(cap, specs);
    // The runtime parser gives the same 400 (message and details) as sysmara start
    expect(content).toMatch(/import \{[^}]*parseListQuery[^}]*\} from '@sysmara\/core';/);
    expect(content).toContain('const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, ');
    expect(content).not.toContain('ValidationError');
  });

  it('does not import ValidationError for handlers that never need it', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'create_user',
      description: 'Creates a user',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
    };

    const content = generateCapabilityImpl(cap, specs);
    expect(content).not.toContain('ValidationError');
  });

  it('generates delete for delete_ capability', () => {
    const specs = makeSpecs();
    const cap = {
      name: 'delete_user',
      description: 'Deletes a user',
      module: 'auth',
      entities: ['user'],
      input: [],
      output: [],
      policies: [],
      invariants: [],
    };

    const content = generateCapabilityImpl(cap, specs);
    expect(content).toContain('repo.delete');
  });
});

describe('generatePolicyImpl', () => {
  it('reads the policy from the generated policy table and keeps an editable hook', () => {
    const policy = {
      name: 'admin_policy',
      description: 'Only admins',
      actor: 'authenticated_user',
      capabilities: ['create_user'],
      conditions: [
        { field: 'actor.role', operator: 'in' as const, value: ['admin'] },
      ],
      effect: 'allow' as const,
    };

    const content = generatePolicyImpl(policy);
    expect(content).toContain("import { policySpec } from '../generated/wiring/policies.js';");
    expect(content).toContain("export const adminPolicy: PolicySpec = policySpec('admin_policy');");
    expect(content).toContain('return policyPermits(adminPolicy, actor, context);');
    expect(content).not.toContain('void actor');
    expect(content).not.toContain('TODO');
  });

  it('freezes no policy data, so YAML edits take effect on the next build', () => {
    const policy = {
      name: 'no_banned',
      description: 'Banned users are blocked',
      actor: 'any',
      capabilities: ['create_user'],
      conditions: [{ field: 'actor.roles', operator: 'has_role' as const, value: 'banned' }],
      effect: 'deny' as const,
    };
    const content = generatePolicyImpl(policy);
    expect(content).not.toMatch(/has_role|"banned"|'banned'|conditions|effect: /);
    // The same file for an edited policy of the same name
    expect(generatePolicyImpl({ ...policy, effect: 'allow', conditions: [] })).toBe(content);
  });
});

describe('generateInvariantImpl', () => {
  it('generates uniqueness comment for unique invariants', () => {
    const invariant = {
      name: 'email_unique',
      description: 'Email must be unique',
      entity: 'user',
      rule: 'No two users may share the same email',
      severity: 'error' as const,
      enforcement: 'runtime' as const,
    };

    const content = generateInvariantImpl(invariant);
    expect(content).toContain('Uniqueness is enforced by the database constraint');
    expect(content).not.toContain('void entity');
  });

  it('generates field check for not_empty invariants', () => {
    const invariant = {
      name: 'title_must_not_be_empty',
      description: 'Task title cannot be empty',
      entity: 'task',
      rule: 'Title must not be empty',
      severity: 'error' as const,
      enforcement: 'runtime' as const,
    };

    const content = generateInvariantImpl(invariant);
    expect(content).toContain("=== ''");
    expect(content).toContain('InvariantViolation');
  });
});

describe('generateServiceImpl', () => {
  it('generates ORM-based service methods', () => {
    const specs = makeSpecs({
      capabilities: [
        { name: 'create_user', description: 'Creates a user', module: 'auth', entities: ['user'], input: [], output: [], policies: [], invariants: [] },
        { name: 'get_user', description: 'Gets a user', module: 'auth', entities: ['user'], input: [], output: [], policies: [], invariants: [] },
      ],
    });
    const mod = {
      name: 'auth',
      description: 'Auth module',
      entities: ['user'],
      capabilities: ['create_user', 'get_user'],
      allowedDependencies: [],
      forbiddenDependencies: [],
    };

    const content = generateServiceImpl(mod, specs);
    expect(content).toContain('SysmaraORM');
    expect(content).toContain('this.orm');
    expect(content).toContain('repo.create');
    expect(content).toContain('repo.findById');
    expect(content).not.toContain('throw new Error(\'Not implemented');
  });
});

describe('generateCapabilityImpl id handling at runtime', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  interface FakeRepo {
    findById: (id: string) => Promise<Record<string, unknown> | null>;
    update: (id: string, data: Record<string, unknown>) => Promise<Record<string, unknown>>;
    delete: (id: string) => Promise<void>;
  }

  interface LoadedHandler {
    handle: (ctx: HandlerContext) => Promise<unknown>;
    calls: Array<[string, string, unknown?]>;
  }

  /** Writes the generated app (handler + wiring) with `@sysmara/core` pointing at src, then imports the handler. */
  async function loadHandler(name: string): Promise<LoadedHandler> {
    const cap: CapabilitySpec = {
      name, description: name, module: 'content', entities: ['post'],
      input: [{ name: 'id', type: 'string', required: true }, { name: 'title', type: 'string', required: false }], output: [], policies: [], invariants: [],
    };
    const post = {
      name: 'post', description: 'A post', module: 'content',
      fields: [
        { name: 'id', type: 'string', required: true },
        { name: 'title', type: 'string', required: false },
        { name: 'status', type: 'string', required: false },
      ],
    };
    const specs = makeSpecs({ entities: [post], capabilities: [cap] });
    const appDir = await writeGeneratedApp(dir, specs);
    const mod = (await import(pathToFileURL(join(appDir, 'capabilities', `${name}.ts`)).href)) as Record<string, unknown>;
    const calls: Array<[string, string, unknown?]> = [];
    const repo: FakeRepo = {
      findById: async (id) => { calls.push(['findById', id]); return { id }; },
      update: async (id, data) => { calls.push(['update', id, data]); return { id, ...data }; },
      delete: async (id) => { calls.push(['delete', id]); },
    };
    const setOrm = mod['setOrm'] as (orm: unknown) => void;
    setOrm({ repository: () => repo });
    const pascal = name.split('_').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
    return { handle: mod[`handle${pascal}`] as LoadedHandler['handle'], calls };
  }

  function ctx(overrides: Partial<HandlerContext> = {}): HandlerContext {
    return {
      params: {}, query: {}, body: undefined,
      actor: { id: 'a', roles: [], attributes: {} }, capability: 'x',
      ...overrides,
    };
  }

  it.each(['publish_post', 'get_post', 'update_post', 'delete_post', 'untag_post'])(
    '%s without a body or :id param rejects with ValidationError',
    async (name) => {
      const { handle, calls } = await loadHandler(name);
      await expect(handle(ctx())).rejects.toBeInstanceOf(ValidationError);
      await expect(handle(ctx({ body: { id: '' } }))).rejects.toThrow('Missing required field: id');
      expect(calls).toEqual([]);
    },
    30_000,
  );

  it('status handler takes the id from route params when the body is empty', async () => {
    const { handle, calls } = await loadHandler('publish_post');
    await expect(handle(ctx({ params: { id: 'p1' } }))).resolves.toEqual({ id: 'p1', status: 'published' });
    expect(calls).toEqual([['findById', 'p1'], ['update', 'p1', { status: 'published' }]]);
  }, 30_000);

  it('update handler strips id from the update payload', async () => {
    const { handle, calls } = await loadHandler('update_post');
    await handle(ctx({ body: { id: 'p2', title: 'T' } }));
    expect(calls).toEqual([['findById', 'p2'], ['update', 'p2', { title: 'T' }]]);
  }, 30_000);
});

describe('generated literals are escaped', () => {
  /** Transpiles generated TypeScript and returns its syntax errors (none = it parses). */
  function syntaxErrors(source: string): string[] {
    const out = ts.transpileModule(source, {
      reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  }

  /** Runs a transpiled module (no imports) and returns its exports. */
  function load(source: string): Record<string, unknown> {
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const moduleExports: Record<string, unknown> = {};
    new Function('exports', js)(moduleExports);
    return moduleExports;
  }

  it('entity constraint values: a pattern with "/" and an enum value with a quote', () => {
    const src = generateEntityImpl({
      name: 'doc',
      description: 'Docs */ with a comment terminator',
      module: 'm',
      fields: [
        { name: 'path', type: 'string', required: true, constraints: [{ type: 'pattern', value: '^a/b$' }] },
        { name: 'kind', type: 'string', required: true, constraints: [{ type: 'enum', value: ["it's", 'plain'] }] },
      ],
    });
    expect(syntaxErrors(src)).toEqual([]);
    const validate = load(src).validateDoc as (data: unknown) => boolean;
    expect(validate({ path: 'a/b', kind: "it's" })).toBe(true);
    expect(validate({ path: 'a/c', kind: "it's" })).toBe(false);
    expect(validate({ path: 'a/b', kind: 'other' })).toBe(false);
  });

  it('service classes: transition targets, field names and descriptions', () => {
    const specs = makeSpecs({
      entities: [{
        name: 'post', description: 'p', module: 'content',
        fields: [{ name: 'id', type: 'string', required: true }, { name: 'review-state', type: 'string', required: false }],
      }],
      capabilities: [
        {
          name: 'approve_post', description: 'Approves */ a post', module: 'content', entities: ['post'],
          input: [], output: [], policies: [], invariants: [],
          transition: { field: 'review-state', to: "it's approved" },
        },
      ],
      modules: [{ name: 'content', description: 'Content */ module', entities: ['post'], capabilities: ['approve_post'], allowedDependencies: [], forbiddenDependencies: [] }],
    });
    const mod = specs.modules[0];
    if (!mod) throw new Error('no module');
    const src = generateServiceImpl(mod, specs);
    expect(syntaxErrors(src)).toEqual([]);
    expect(src).toContain('const changes = transitionUpdate(approvePostWiring);');
    expect(src).toContain('return repo.update(id, changes);');
    // the transition itself is in the wiring, escaped by the wiring compiler
    expect(capabilityWiring(must(specs.capabilities[0], 'capability'), specs).transition).toEqual({ field: 'review-state', to: "it's approved" });
  });

  it('service classes apply the capability write plans', () => {
    const specs = makeSpecs({
      entities: [{
        name: 'post', description: 'p', module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
          { name: 'author_id', type: 'string', required: true },
        ],
      }],
      capabilities: [
        { name: 'create_post', description: 'c', module: 'content', entities: ['post'], input: [{ name: 'title', type: 'string', required: true }], output: [], policies: [], invariants: [] },
        { name: 'update_post', description: 'u', module: 'content', entities: ['post'], input: [{ name: 'title', type: 'string', required: false }], output: [], policies: [], invariants: [] },
      ],
      modules: [{ name: 'content', description: 'c', entities: ['post'], capabilities: ['create_post', 'update_post'], allowedDependencies: [], forbiddenDependencies: [] }],
    });
    const mod = specs.modules[0];
    if (!mod) throw new Error('no module');
    const src = generateServiceImpl(mod, specs);
    expect(syntaxErrors(src)).toEqual([]);
    expect(src).toContain('validateRequiredInputs(createPostWiring.requiredInputs, input);');
    expect(src).toContain('pickWritableInput(input, createPostWiring.createPlan)');
    expect(src).toContain('pickWritableInput(data, updatePostWiring.updatePlan)');
    expect(src).not.toContain('repo.create(input as');
  });
});

describe('generateServiceImpl associate / dissociate at runtime', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const field = (name: string): { name: string; type: string; required: boolean } => ({ name, type: 'string', required: true });
  const specs = makeSpecs({
    entities: [
      { name: 'post', description: 'p', module: 'content', fields: [field('id'), field('title')] },
      { name: 'tag', description: 't', module: 'content', fields: [field('id'), field('label')] },
      { name: 'post_tag', description: 'j', module: 'content', fields: [field('id'), field('post_id'), field('tag_id'), { name: 'note', type: 'string', required: false }] },
    ],
    capabilities: [
      {
        name: 'tag_post', description: 'tag', module: 'content', entities: ['post', 'tag', 'post_tag'],
        input: [{ name: 'tag_id', type: 'string', required: true }], output: [], policies: [], invariants: [],
      },
      {
        name: 'untag_post', description: 'untag', module: 'content', entities: ['post', 'tag', 'post_tag'],
        input: [{ name: 'id', type: 'string', required: true }], output: [], policies: [], invariants: [],
      },
    ],
    modules: [{ name: 'content', description: 'c', entities: ['post', 'tag', 'post_tag'], capabilities: ['tag_post', 'untag_post'], allowedDependencies: [], forbiddenDependencies: [] }],
  });

  interface ContentService {
    tagPost: (input: unknown) => Promise<unknown>;
    untagPost: (input: unknown) => Promise<unknown>;
  }

  async function loadService(): Promise<{ service: ContentService; calls: unknown[][] }> {
    const appDir = await writeGeneratedApp(dir, specs);
    const mod = (await import(pathToFileURL(join(appDir, 'services', 'content.ts')).href)) as Record<string, unknown>;
    const calls: unknown[][] = [];
    const orm = {
      repository: (entity: string, capability: string) => ({
        create: async (data: Record<string, unknown>) => {
          calls.push(['create', entity, capability, data]);
          return { id: 'pt1', ...data };
        },
        delete: async (id: string) => {
          calls.push(['delete', entity, capability, id]);
        },
      }),
    };
    const Service = mod['ContentService'] as new (orm: unknown) => ContentService;
    return { service: new Service(orm), calls };
  }

  it('associate writes a link row: declared inputs only, owner key from input.<owner>_id', async () => {
    const { service, calls } = await loadService();
    await expect(service.tagPost({ post_id: 'p1', tag_id: 't1' })).resolves.toEqual({ id: 'pt1', post_id: 'p1', tag_id: 't1' });
    expect(calls).toEqual([['create', 'post_tag', 'tag_post', { post_id: 'p1', tag_id: 't1' }]]);
  }, 30_000);

  it('associate drops undeclared link columns and rejects keys that are not columns', async () => {
    const { service, calls } = await loadService();
    await service.tagPost({ post_id: 'p1', tag_id: 't1', note: 'x' });
    expect(calls).toEqual([['create', 'post_tag', 'tag_post', { post_id: 'p1', tag_id: 't1' }]]);
    await expect(service.tagPost({ post_id: 'p1', tag_id: 't1', bogus: 1 })).rejects.toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(1);
  }, 30_000);

  it('dissociate deletes the link row named by input.id, and requires it', async () => {
    const { service, calls } = await loadService();
    await expect(service.untagPost({ id: 'pt1' })).resolves.toBeUndefined();
    expect(calls).toEqual([['delete', 'post_tag', 'untag_post', 'pt1']]);
    await expect(service.untagPost({})).rejects.toThrow('Missing required field: id');
    await expect(service.untagPost(null)).rejects.toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(1);
  }, 30_000);
});
