/**
 * Pins the exact code emitted by `sysmara scaffold` in stub mode and
 * implement mode. Generated code is a contract with users' repos: any
 * change here should be deliberate.
 */
import { describe, it, expect } from 'vitest';
import {
  generateEntityStub,
  generateCapabilityStub,
  generatePolicyStub,
  generateInvariantStub,
  generateServiceStub,
} from '../../src/scaffold/generators.js';
import {
  generateEntityImpl,
  generateCapabilityImpl,
  generatePolicyImpl,
  generateInvariantImpl,
  generateServiceImpl,
} from '../../src/scaffold/generators-impl.js';
import type { CapabilitySpec, SystemSpecs } from '../../src/types/index.js';

function makeCapability(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: `Capability ${name}`,
    module: 'content',
    entities: ['post'],
    input: [{ name: 'title', type: 'string', required: true }],
    output: [{ name: 'id', type: 'string', required: true }],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'post',
        description: 'A blog post',
        module: 'content',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true, description: 'Headline', constraints: [{ type: 'minLength', value: 1 }, { type: 'maxLength', value: 200 }] },
          { name: 'status', type: 'string', required: true, constraints: [{ type: 'enum', value: ['draft', 'published'] }] },
          { name: 'views', type: 'number', required: false, constraints: [{ type: 'min', value: 0 }] },
          { name: 'featured', type: 'boolean', required: true },
        ],
      },
    ],
    capabilities: [
      makeCapability('create_post', { policies: ['author_only'], invariants: ['post_title_not_empty'] }),
      makeCapability('publish_post'),
    ],
    policies: [
      {
        name: 'author_only',
        description: 'Only authors may write',
        actor: 'user',
        capabilities: ['create_post'],
        conditions: [
          { field: 'actor.roles', operator: 'in', value: ['author', 'editor'] },
          { field: 'actor.id', operator: 'exists', value: '' },
        ],
        effect: 'allow',
      },
    ],
    invariants: [
      {
        name: 'post_title_not_empty',
        description: 'Post title must not be empty',
        entity: 'post',
        rule: 'title must not be empty',
        severity: 'error',
        enforcement: 'runtime',
      },
    ],
    modules: [
      {
        name: 'content',
        description: 'Content management',
        entities: ['post'],
        capabilities: ['create_post', 'publish_post'],
        allowedDependencies: [],
        forbiddenDependencies: [],
      },
    ],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

/** The handler function and everything after it. */
function handlerSection(source: string): string {
  return source.slice(source.indexOf('export async function handle'));
}

/** All import lines, in order. */
function importLines(source: string): string[] {
  return source.split('\n').filter((l) => l.startsWith('import '));
}

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture is missing ${what}`);
  return value;
}

const specs = makeSpecs();
const post = defined(specs.entities[0], 'entity');
const policy = defined(specs.policies[0], 'policy');
const invariant = defined(specs.invariants[0], 'invariant');
const mod = defined(specs.modules[0], 'module');

describe('scaffold stub mode', () => {
  it('entity stub', () => {
    expect(generateEntityStub(post)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: entity:post
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/entities.yaml
      // ============================================================

      /**
       * A blog post
       * Module: content
       */
      export interface Post {
        id: string;
        /** Headline */
        title: string;
        status: string;
        views?: number;
        featured: boolean;
      }

      /**
       * Runtime validation helper.
       * TODO: Implement field-level validation logic.
       */
      export function validatePost(data: unknown): data is Post {
        if (typeof data !== 'object' || data === null) return false;
        const obj = data as Record<string, unknown>;
        if (obj.id === undefined) return false;
        if (obj.title === undefined) return false;
        if (obj.status === undefined) return false;
        if (obj.featured === undefined) return false;
        return true;
      }
      "
    `);
  });

  it('capability stub', () => {
    expect(generateCapabilityStub(makeCapability('create_post', { policies: ['author_only'], invariants: ['post_title_not_empty'] }), specs)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: capability:create_post
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/capabilities.yaml
      // ============================================================

      import type { HandlerContext, SysmaraORM } from '@sysmara/core';
      import type { CreatePostInput, CreatePostOutput } from '../generated/routes/create_post.js';

      // Shared ORM instance, injected once at startup (registerCapabilities in app/generated/handlers-index.ts)
      let orm: SysmaraORM | undefined;

      /** Set the shared ORM instance (call once at app startup). */
      export function setOrm(instance: SysmaraORM): void {
        orm = instance;
      }

      /**
       * Capability create_post
       *
       * Module: content
       * Entities: post
       * Policies: author_only
       * Invariants: post_title_not_empty
       */
      export async function handleCreatePost(ctx: HandlerContext): Promise<CreatePostOutput> {
        const input = ctx.body as CreatePostInput;

        // TODO: Enforce policy: author_only
        // TODO: Load entity: post
        // TODO: Implement business logic

        // TODO: Validate invariant: post_title_not_empty
        void input; // remove when implemented
        void orm; // use orm.repository(...) when implemented
        throw new Error('Not implemented: create_post');
      }
      "
    `);
  });

  it('policy stub', () => {
    expect(generatePolicyStub(policy)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: policy:author_only
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/policies.yaml
      // ============================================================

      import type { ActorContext } from '@sysmara/core';

      /**
       * Only authors may write
       *
       * Actor: user
       * Effect: allow
       * Capabilities: create_post
       */
      export function enforceAuthorOnly(actor: ActorContext): boolean {
        // Condition: actor.roles in [author, editor]
        // Condition: actor.id exists 
        // TODO: Implement policy logic

        void actor; // remove when implemented
        return false; // default deny — change after implementing
      }
      "
    `);
  });

  it('invariant stub', () => {
    expect(generateInvariantStub(invariant)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: invariant:post_title_not_empty
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/invariants.yaml
      // ============================================================

      import type { Post } from '../entities/post.js';

      /**
       * Post title must not be empty
       *
       * Entity: post
       * Rule: title must not be empty
       * Severity: error
       * Enforcement: runtime
       */
      export interface InvariantViolation {
        invariant: string;
        message: string;
        severity: 'error' | 'warning';
      }

      /**
       * Validates the post_title_not_empty invariant.
       * Returns null if valid, or a violation describing the breach.
       *
       * TODO: Implement rule: "title must not be empty"
       */
      export function validatePostTitleNotEmpty(entity: Post): InvariantViolation | null {
        // TODO: Implement invariant check

        void entity; // remove when implemented
        return null; // assume valid until implemented
      }
      "
    `);
  });

  it('service stub', () => {
    expect(generateServiceStub(mod, specs)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: service:content
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/modules.yaml
      // ============================================================

      /**
       * Service layer for the content module.
       * Content management
       *
       * Capabilities:
       *   - create_post
       *   - publish_post
       *
       * TODO: Inject dependencies (repositories, adapters) via constructor.
       */
      export class ContentService {
        constructor() {
          // TODO: inject repository, logger, external adapters
        }

        /**
         * Capability create_post
         * TODO: Implement create_post
         */
        async createPost(input: unknown): Promise<unknown> {
          void input; // remove when implemented
          throw new Error('Not implemented: create_post');
        }

        /**
         * Capability publish_post
         * TODO: Implement publish_post
         */
        async publishPost(input: unknown): Promise<unknown> {
          void input; // remove when implemented
          throw new Error('Not implemented: publish_post');
        }
      }
      "
    `);
  });
});

describe('scaffold implement mode: capability handlers', () => {
  it('create handler (full file, with policy and invariant)', () => {
    expect(generateCapabilityImpl(makeCapability('create_post', { policies: ['author_only'], invariants: ['post_title_not_empty'] }), specs)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: capability:create_post
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/capabilities.yaml
      // Spec data (route, policies, plans, defaults, outputs) is read from the
      // generated wiring, which every \`sysmara build\` rewrites from the specs.
      // ============================================================

      import type { HandlerContext } from '@sysmara/core';
      import { SysmaraORM, enforcePolicies, policyContextFor, validateRequiredInputs, pickWritableInput, projectOutput } from '@sysmara/core';
      import type { CreatePostInput, CreatePostOutput } from '../generated/routes/create_post.js';
      import { wiring } from '../generated/wiring/capabilities/create_post.js';
      import { checkInvariants } from '../generated/invariants-index.js';
      import type { Post } from '../entities/post.js';

      // Initialize ORM (in production, share a single instance across handlers)
      let orm: SysmaraORM;

      function getOrm(ctx: HandlerContext): SysmaraORM {
        if (!orm) {
          // ORM should be initialized at app startup and injected via context
          throw new Error('ORM not initialized. Set up SysmaraORM at app startup.');
        }
        return orm;
      }

      /** Set the shared ORM instance (called once at startup by registerCapabilities). */
      export function setOrm(instance: SysmaraORM): void {
        orm = instance;
      }

      /**
       * Capability create_post
       *
       * Module: content
       */
      export async function handleCreatePost(ctx: HandlerContext): Promise<CreatePostOutput> {
        const input = ctx.body as CreatePostInput;
        const orm = getOrm(ctx);

        // Policies from the specs (wiring.policies): a matching deny or no matching allow is a 403
        enforcePolicies(wiring.policies, ctx.actor, policyContextFor(ctx));

        // A request that omits a required input is a 400, exactly as in sysmara start
        validateRequiredInputs(wiring.requiredInputs, input);

        // Required entity fields the request omits get their spec defaults; only declared
        // capability inputs are written, and keys unknown to the entity and the capability are a 400
        const data = { ...wiring.createDefaults, ...pickWritableInput(input, wiring.createPlan) };
        // Invariants of the record (wiring.invariants, by name), checked before anything is written (422)
        checkInvariants(wiring.invariants, data);

        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        const result = await repo.create(data as unknown as Partial<Post>);

        return projectOutput(result, wiring.outputFields) as unknown as CreatePostOutput;
      }
      "
    `);
  });

  it('get handler', () => {
    const src = generateCapabilityImpl(makeCapability('get_post'), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeRecord, projectOutput } from '@sysmara/core';",
        "import type { GetPostInput, GetPostOutput } from '../generated/routes/get_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/get_post.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleGetPost(ctx: HandlerContext): Promise<GetPostOutput> {
        const input = ctx.body as GetPostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        const { record: result } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

        return projectOutput(result, wiring.outputFields) as unknown as GetPostOutput;
      }
      "
    `);
  });

  it('list handler', () => {
    const src = generateCapabilityImpl(makeCapability('list_posts'), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, enforcePolicies, policyContextFor, parseListQuery, projectOutput } from '@sysmara/core';",
        "import type { ListPostsInput, ListPostsOutput } from '../generated/routes/list_posts.js';",
        "import { wiring } from '../generated/wiring/capabilities/list_posts.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleListPosts(ctx: HandlerContext): Promise<ListPostsOutput> {
        const input = ctx.body as ListPostsInput;
        const orm = getOrm(ctx);

        // Policies from the specs (wiring.policies): a matching deny or no matching allow is a 403
        enforcePolicies(wiring.policies, ctx.actor, policyContextFor(ctx));

        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        // Filters (declared inputs only), pagination and ordering, parsed as in sysmara start
        const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, wiring.listPlan);
        const results = await repo.findMany(filters as Partial<Post> | undefined, { limit, offset, orderBy, orderDir });

        return { items: projectOutput(results, wiring.outputFields), count: results.length, limit, offset } as unknown as ListPostsOutput;
      }
      "
    `);
  });

  it('update handler (with invariant)', () => {
    const src = generateCapabilityImpl(makeCapability('update_post', { invariants: ['post_title_not_empty'] }), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeRecord, pickWritableInput, projectOutput } from '@sysmara/core';",
        "import type { UpdatePostInput, UpdatePostOutput } from '../generated/routes/update_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/update_post.js';",
        "import { checkInvariants } from '../generated/invariants-index.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleUpdatePost(ctx: HandlerContext): Promise<UpdatePostOutput> {
        const input = ctx.body as UpdatePostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        const { id, record } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

        // Only declared inputs (never id) are written, as in sysmara start
        const data = pickWritableInput(ctx.body, wiring.updatePlan);
        // Invariants of the record (wiring.invariants, by name), checked before anything is written (422)
        checkInvariants(wiring.invariants, { ...record, ...data });

        const result = await repo.update(id, data as Partial<Post>);

        return projectOutput(result, wiring.outputFields) as unknown as UpdatePostOutput;
      }
      "
    `);
  });

  it('delete handler', () => {
    const src = generateCapabilityImpl(makeCapability('delete_post'), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeRecord } from '@sysmara/core';",
        "import type { DeletePostInput, DeletePostOutput } from '../generated/routes/delete_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/delete_post.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleDeletePost(ctx: HandlerContext): Promise<DeletePostOutput> {
        const input = ctx.body as DeletePostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        const { id } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

        await repo.delete(id);

        return { success: true, deleted: id } as unknown as DeletePostOutput;
      }
      "
    `);
  });

  it('status-transition handler (publish_)', () => {
    const src = generateCapabilityImpl(makeCapability('publish_post'), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeRecord, transitionUpdate, projectOutput } from '@sysmara/core';",
        "import type { PublishPostInput, PublishPostOutput } from '../generated/routes/publish_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/publish_post.js';",
        "import { checkInvariants } from '../generated/invariants-index.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handlePublishPost(ctx: HandlerContext): Promise<PublishPostOutput> {
        const input = ctx.body as PublishPostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const repo = orm.repository<Post>(wiring.entity, wiring.capability);
        const { id, record } = await authorizeRecord(wiring.policies, ctx, (recordId) => repo.findById(recordId), wiring);

        // Set only the transitioned field (wiring.transition); other body fields are ignored
        const data = transitionUpdate(wiring);
        // Invariants of the record (wiring.invariants, by name), checked before anything is written (422)
        checkInvariants(wiring.invariants, { ...record, ...data });

        const result = await repo.update(id, data as Partial<Post>);

        return projectOutput(result, wiring.outputFields) as unknown as PublishPostOutput;
      }
      "
    `);
  });

  it('association handler (tag_ with a second entity)', () => {
    const src = generateCapabilityImpl(makeCapability('tag_post', { entities: ['post', 'post_tag'] }), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeOptionalRecord, pickAssociationInput, projectOutput } from '@sysmara/core';",
        "import type { TagPostInput, TagPostOutput } from '../generated/routes/tag_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/tag_post.js';",
        "import { checkInvariants } from '../generated/invariants-index.js';",
        "import type { Post } from '../entities/post.js';",
        "import type { PostTag } from '../entities/post_tag.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleTagPost(ctx: HandlerContext): Promise<TagPostOutput> {
        const input = ctx.body as TagPostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const target = orm.repository<Post>(wiring.entity, wiring.capability);
        await authorizeOptionalRecord(wiring.policies, ctx, (recordId) => target.findById(recordId), wiring);

        // Only declared inputs are written; the owner foreign key comes from the route :id,
        // never the body (as in sysmara start)
        const data = pickAssociationInput(ctx, wiring.associationPlan);
        // Invariants of the record (wiring.invariants, by name), checked before anything is written (422)
        checkInvariants(wiring.invariants, data);

        const repo = orm.repository<PostTag>(wiring.linkEntity, wiring.capability);
        const result = await repo.create(data as unknown as Partial<PostTag>);

        return projectOutput(result, wiring.outputFields) as unknown as TagPostOutput;
      }
      "
    `);
  });

  it('dissociation handler (untag_ with a second entity)', () => {
    const src = generateCapabilityImpl(makeCapability('untag_post', { entities: ['post', 'post_tag'] }), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeOptionalRecord, resolveDissociationId } from '@sysmara/core';",
        "import type { UntagPostInput, UntagPostOutput } from '../generated/routes/untag_post.js';",
        "import { wiring } from '../generated/wiring/capabilities/untag_post.js';",
        "import type { Post } from '../entities/post.js';",
        "import type { PostTag } from '../entities/post_tag.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleUntagPost(ctx: HandlerContext): Promise<UntagPostOutput> {
        const input = ctx.body as UntagPostInput;
        const orm = getOrm(ctx);

        // Load the target record and enforce wiring.policies against it (403 before 400/404)
        const target = orm.repository<Post>(wiring.entity, wiring.capability);
        await authorizeOptionalRecord(wiring.policies, ctx, (recordId) => target.findById(recordId), wiring);

        // Remove the link row named by the body id; it must belong to the :id owner (else 404),
        // exactly as in sysmara start
        const repo = orm.repository<PostTag>(wiring.linkEntity, wiring.capability);
        const id = await resolveDissociationId(ctx, wiring.associationPlan, (recordId) => repo.findById(recordId));
        await repo.delete(id);

        return { success: true, deleted: id } as unknown as UntagPostOutput;
      }
      "
    `);
  });

  it('handler for a capability without entities imports no entity type', () => {
    const src = generateCapabilityImpl(makeCapability('create_thing', { entities: [] }), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, enforcePolicies, policyContextFor, validateRequiredInputs, pickWritableInput, projectOutput } from '@sysmara/core';",
        "import type { CreateThingInput, CreateThingOutput } from '../generated/routes/create_thing.js';",
        "import { wiring } from '../generated/wiring/capabilities/create_thing.js';",
        "import { checkInvariants } from '../generated/invariants-index.js';",
      ]
    `);
    expect(src).toContain('orm.repository<Record<string, unknown>>(wiring.entity, wiring.capability)');
    expect(src).not.toContain('Unknown');
  });
});

describe('scaffold implement mode: other files', () => {
  it('entity impl', () => {
    expect(generateEntityImpl(post)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: entity:post
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/entities.yaml
      // ============================================================

      /**
       * A blog post
       * Module: content
       */
      export interface Post {
        id: string;
        /** Headline */
        title: string;
        status: string;
        views?: number;
        featured: boolean;
      }

      /**
       * Runtime validation for Post.
       * Checks required fields, types, and constraint rules.
       */
      export function validatePost(data: unknown): data is Post {
        if (typeof data !== 'object' || data === null) return false;
        const obj = data as Record<string, unknown>;
        if (obj.id === undefined || obj.id === null) return false;
        if (typeof obj.id !== 'string') return false;
        if (obj.title === undefined || obj.title === null) return false;
        if (typeof obj.title !== 'string') return false;
        if (typeof obj.title === 'string' && obj.title.length < 1) return false;
        if (typeof obj.title === 'string' && obj.title.length > 200) return false;
        if (obj.status === undefined || obj.status === null) return false;
        if (typeof obj.status !== 'string') return false;
        if (obj.status !== undefined && !['draft', 'published'].includes(obj.status as string)) return false;
        if (typeof obj.views === 'number' && obj.views < 0) return false;
        if (obj.featured === undefined || obj.featured === null) return false;
        if (typeof obj.featured !== 'boolean') return false;
        return true;
      }
      "
    `);
  });

  it('policy impl', () => {
    expect(generatePolicyImpl(policy)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: policy:author_only
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/policies.yaml
      // The policy itself is read from the generated policy table: edit the YAML,
      // not this file, to change who is allowed.
      // ============================================================

      import type { ActorContext, PolicyEvaluationContext, PolicySpec } from '@sysmara/core';
      import { policyPermits } from '@sysmara/core';
      import { policySpec } from '../generated/wiring/policies.js';

      /**
       * Only authors may write
       *
       * As currently declared in the specs (a deny-all policy once it is removed from them).
       */
      export const authorOnlyPolicy: PolicySpec = policySpec('author_only');

      /**
       * Whether author_only lets the actor through on its own: an allow policy
       * when every condition holds, a deny policy unless every condition holds.
       */
      export function enforceAuthorOnly(actor: ActorContext, context: PolicyEvaluationContext = {}): boolean {
        return policyPermits(authorOnlyPolicy, actor, context);
      }
      "
    `);
  });

  it('invariant impl', () => {
    expect(generateInvariantImpl(invariant)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: invariant:post_title_not_empty
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/invariants.yaml
      // Checked by name before writes: app/generated/invariants-index.ts registers
      // validatePostTitleNotEmpty, and handlers call checkInvariants(wiring.invariants, record).
      // ============================================================

      import type { Post } from '../entities/post.js';

      /**
       * Post title must not be empty
       *
       * Entity: post
       * Rule: title must not be empty
       * Severity: error
       * Enforcement: runtime
       */
      export interface InvariantViolation {
        invariant: string;
        message: string;
        severity: 'error' | 'warning';
      }

      /**
       * Validates the post_title_not_empty invariant.
       * Returns null if valid, or a violation describing the breach.
       */
      export function validatePostTitleNotEmpty(entity: Post): InvariantViolation | null {
        const value = (entity as Record<string, unknown>).title;
        if (value === undefined || value === null || value === '') {
          return {
            invariant: 'post_title_not_empty',
            message: 'Post title must not be empty',
            severity: 'error',
          };
        }
        return null;
      }
      "
    `);
  });

  it('service impl', () => {
    expect(generateServiceImpl(mod, specs)).toMatchInlineSnapshot(`
      "// ============================================================
      // SCAFFOLD: service:content
      // Edit Zone: editable — generated once, safe to modify
      // Source: system/modules.yaml
      // Spec data is read from the generated wiring of each capability.
      // ============================================================

      import { SysmaraORM, ValidationError, pickWritableInput, transitionUpdate, validateRequiredInputs } from '@sysmara/core';
      import { checkInvariants } from '../generated/invariants-index.js';
      import { wiring as createPostWiring } from '../generated/wiring/capabilities/create_post.js';
      import { wiring as publishPostWiring } from '../generated/wiring/capabilities/publish_post.js';

      /**
       * Service layer for the content module.
       * Content management
       *
       * Capabilities:
       *   - create_post
       *   - publish_post
       */
      export class ContentService {
        private orm: SysmaraORM;

        constructor(orm: SysmaraORM) {
          this.orm = orm;
        }

        /**
         * Capability create_post
         */
        async createPost(input: unknown): Promise<unknown> {
          validateRequiredInputs(createPostWiring.requiredInputs, input);
          const data = { ...createPostWiring.createDefaults, ...pickWritableInput(input, createPostWiring.createPlan) };
          checkInvariants(createPostWiring.invariants, data);
          const repo = this.orm.repository<Record<string, unknown>>(createPostWiring.entity, createPostWiring.capability);
          return repo.create(data);
        }

        /**
         * Capability publish_post
         */
        async publishPost(input: unknown): Promise<unknown> {
          const id = (input as Record<string, unknown> | null | undefined)?.id;
          if (typeof id !== 'string' || id === '') {
            throw new ValidationError('Missing required field: id', { field: 'id' });
          }
          const repo = this.orm.repository<Record<string, unknown>>(publishPostWiring.entity, publishPostWiring.capability);
          const changes = transitionUpdate(publishPostWiring);
          if (publishPostWiring.invariants.length > 0) checkInvariants(publishPostWiring.invariants, { ...(await repo.findById(id)), ...changes });
          return repo.update(id, changes);
        }
      }
      "
    `);
  });
});
