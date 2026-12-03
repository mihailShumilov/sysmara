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

      // Shared ORM instance, injected once at startup by app/server.ts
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
      // ============================================================

      import type { HandlerContext } from '@sysmara/core';
      import { SysmaraORM, enforcePolicies, policyContextFor, validateRequiredInputs, pickWritableInput, projectOutput } from '@sysmara/core';
      import type { CreatePostInput, CreatePostOutput } from '../generated/routes/create_post.js';
      import type { Post } from '../entities/post.js';

      import { authorOnlyPolicy } from '../policies/author_only.js';
      import { validatePostTitleNotEmpty } from '../invariants/post_title_not_empty.js';

      // Initialize ORM (in production, share a single instance across handlers)
      let orm: SysmaraORM;

      function getOrm(ctx: HandlerContext): SysmaraORM {
        if (!orm) {
          // ORM should be initialized at app startup and injected via context
          throw new Error('ORM not initialized. Set up SysmaraORM at app startup.');
        }
        return orm;
      }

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
        const orm = getOrm(ctx);

        enforcePolicies([authorOnlyPolicy], ctx.actor, policyContextFor(ctx));

        // Reject a request that omits a required input (400), exactly as sysmara start does
        validateRequiredInputs(["title"], input);

        // Other required post fields the request omits get their spec defaults (as in sysmara start)
        const defaults: Record<string, unknown> = {"status":"draft","featured":false};
        // Only declared capability inputs are written; keys unknown to the entity and the capability are a 400
        const data = { ...defaults, ...pickWritableInput(input, {"entity":"post","writable":["title"],"known":["id","title","status","views","featured"],"types":{"title":"string"}}) };

        // Create post using ORM repository
        const repo = orm.repository<Post>('post', 'create_post');
        const result = await repo.create(data as unknown as Partial<Post>);

        const postTitleNotEmptyViolation = validatePostTitleNotEmpty(result as unknown as Post);
        if (postTitleNotEmptyViolation) {
          throw new Error(\`Invariant violation: \${postTitleNotEmptyViolation.message}\`);
        }

        return projectOutput(result, ["id"]) as unknown as CreatePostOutput;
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
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleGetPost(ctx: HandlerContext): Promise<GetPostOutput> {
        const input = ctx.body as GetPostInput;
        const orm = getOrm(ctx);

        // Find post by ID; policies are enforced against the loaded record (403 before 400/404)
        const repo = orm.repository<Post>('post', 'get_post');
        const { record: result } = await authorizeRecord([], ctx, (recordId) => repo.findById(recordId), { operation: 'read', entity: 'post' });

        return projectOutput(result, ["id"]) as unknown as GetPostOutput;
      }
      "
    `);
  });

  it('list handler', () => {
    const src = generateCapabilityImpl(makeCapability('list_posts'), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, parseListQuery, projectOutput } from '@sysmara/core';",
        "import type { ListPostsInput, ListPostsOutput } from '../generated/routes/list_posts.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleListPosts(ctx: HandlerContext): Promise<ListPostsOutput> {
        const input = ctx.body as ListPostsInput;
        const orm = getOrm(ctx);

        // List post records (use query params for GET requests)
        const repo = orm.repository<Post>('post', 'list_posts');
        // Same query parsing (filters on declared inputs only, pagination, ordering, 400 details) as sysmara start
        const { filters, limit, offset, orderBy, orderDir } = parseListQuery(ctx.query, {"entity":"post","filterable":["title"],"sortable":["id"],"types":{"title":"string"}});
        const results = await repo.findMany(filters as Partial<Post> | undefined, { limit, offset, orderBy, orderDir });

        return { items: projectOutput(results, ["id"]), count: results.length, limit, offset } as unknown as ListPostsOutput;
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
        "import type { Post } from '../entities/post.js';",
        "import { validatePostTitleNotEmpty } from '../invariants/post_title_not_empty.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleUpdatePost(ctx: HandlerContext): Promise<UpdatePostOutput> {
        const input = ctx.body as UpdatePostInput;
        const orm = getOrm(ctx);

        // Load the target post and enforce policies against it (403 before 400/404)
        const repo = orm.repository<Post>('post', 'update_post');
        const { id } = await authorizeRecord([], ctx, (recordId) => repo.findById(recordId), { operation: 'update', entity: 'post' });

        // Update post: only declared inputs (never id) are written, as in sysmara start
        const data = pickWritableInput(ctx.body, {"entity":"post","writable":["title"],"known":["id","title","status","views","featured"],"types":{"title":"string"}});
        const result = await repo.update(id, data as Partial<Post>);

        const postTitleNotEmptyViolation = validatePostTitleNotEmpty(result as unknown as Post);
        if (postTitleNotEmptyViolation) {
          throw new Error(\`Invariant violation: \${postTitleNotEmptyViolation.message}\`);
        }

        return projectOutput(result, ["id"]) as unknown as UpdatePostOutput;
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
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleDeletePost(ctx: HandlerContext): Promise<DeletePostOutput> {
        const input = ctx.body as DeletePostInput;
        const orm = getOrm(ctx);

        // Load the target post and enforce policies against it (403 before 400/404)
        const repo = orm.repository<Post>('post', 'delete_post');
        const { id } = await authorizeRecord([], ctx, (recordId) => repo.findById(recordId), { operation: 'delete', entity: 'post' });

        // Delete post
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
        "import { SysmaraORM, authorizeRecord, projectOutput } from '@sysmara/core';",
        "import type { PublishPostInput, PublishPostOutput } from '../generated/routes/publish_post.js';",
        "import type { Post } from '../entities/post.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handlePublishPost(ctx: HandlerContext): Promise<PublishPostOutput> {
        const input = ctx.body as PublishPostInput;
        const orm = getOrm(ctx);

        // Load the target post and enforce policies against it (403 before 400/404)
        const repo = orm.repository<Post>('post', 'publish_post');
        const { id } = await authorizeRecord([], ctx, (recordId) => repo.findById(recordId), { operation: 'transition', entity: 'post' });

        // Status transition: set post.status to 'published'
        const result = await repo.update(id, { status: "published" } as unknown as Partial<Post>);

        return projectOutput(result, ["id"]) as unknown as PublishPostOutput;
      }
      "
    `);
  });

  it('association handler (tag_ with a second entity)', () => {
    const src = generateCapabilityImpl(makeCapability('tag_post', { entities: ['post', 'post_tag'] }), specs);
    expect(importLines(src)).toMatchInlineSnapshot(`
      [
        "import type { HandlerContext } from '@sysmara/core';",
        "import { SysmaraORM, authorizeOptionalRecord, pickAssociationInput } from '@sysmara/core';",
        "import type { TagPostInput, TagPostOutput } from '../generated/routes/tag_post.js';",
        "import type { Post } from '../entities/post.js';",
        "import type { PostTag } from '../entities/post_tag.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleTagPost(ctx: HandlerContext): Promise<TagPostOutput> {
        const input = ctx.body as TagPostInput;
        const orm = getOrm(ctx);

        // Load the target post and enforce policies against it (403 before 400/404)
        const target = orm.repository<Post>('post', 'tag_post');
        await authorizeOptionalRecord([], ctx, (recordId) => target.findById(recordId), { operation: 'associate', entity: 'post' });

        // Create association record in post_tag: only declared inputs are written and
        // the owner foreign key comes from the route :id, never the body (as in sysmara start)
        const data = pickAssociationInput(ctx, {"entity":"unknown","writable":[],"known":null,"types":{},"owner":"post","ownerKey":null,"idParam":"id"});
        const repo = orm.repository<PostTag>('post_tag', 'tag_post');
        const result = await repo.create(data as unknown as Partial<PostTag>);

        return result as unknown as TagPostOutput;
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
        "import type { Post } from '../entities/post.js';",
        "import type { PostTag } from '../entities/post_tag.js';",
      ]
    `);
    expect(handlerSection(src)).toMatchInlineSnapshot(`
      "export async function handleUntagPost(ctx: HandlerContext): Promise<UntagPostOutput> {
        const input = ctx.body as UntagPostInput;
        const orm = getOrm(ctx);

        // Load the target post and enforce policies against it (403 before 400/404)
        const target = orm.repository<Post>('post', 'untag_post');
        await authorizeOptionalRecord([], ctx, (recordId) => target.findById(recordId), { operation: 'dissociate', entity: 'post' });

        // Remove association record from post_tag named by the body id; it must
        // belong to the :id post (else 404), exactly as in sysmara start
        const repo = orm.repository<PostTag>('post_tag', 'untag_post');
        const id = await resolveDissociationId(ctx, {"entity":"unknown","writable":[],"known":null,"types":{},"owner":"post","ownerKey":null,"idParam":"id"}, (recordId) => repo.findById(recordId));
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
        "import { SysmaraORM, validateRequiredInputs, pickWritableInput } from '@sysmara/core';",
        "import type { CreateThingInput, CreateThingOutput } from '../generated/routes/create_thing.js';",
      ]
    `);
    expect(src).toContain("orm.repository<Unknown>('unknown', 'create_thing')");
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
      // ============================================================

      import type { ActorContext, PolicyEvaluationContext, PolicySpec } from '@sysmara/core';
      import { policyPermits } from '@sysmara/core';

      /**
       * Only authors may write
       *
       * Actor: user
       * Effect: allow
       * Capabilities: create_post
       */
      export const authorOnlyPolicy: PolicySpec = {
        "name": "author_only",
        "description": "Only authors may write",
        "actor": "user",
        "capabilities": [
          "create_post"
        ],
        "conditions": [
          {
            "field": "actor.roles",
            "operator": "in",
            "value": [
              "author",
              "editor"
            ]
          },
          {
            "field": "actor.id",
            "operator": "exists",
            "value": ""
          }
        ],
        "effect": "allow"
      };

      /**
       * Returns true when every condition holds.
       *
       * Conditions:
       *   - actor.roles in [author, editor]
       *   - actor.id exists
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
      // ============================================================

      import { SysmaraORM, ValidationError, pickWritableInput, validateRequiredInputs } from '@sysmara/core';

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
          validateRequiredInputs(["title"], input);
          const defaults: Record<string, unknown> = {"status":"draft","featured":false};
          const repo = this.orm.repository<Record<string, unknown>>('post', 'create_post');
          return repo.create({ ...defaults, ...pickWritableInput(input, {"entity":"post","writable":["title"],"known":["id","title","status","views","featured"],"types":{"title":"string"}}) });
        }

        /**
         * Capability publish_post
         */
        async publishPost(input: unknown): Promise<unknown> {
          const id = (input as Record<string, unknown> | null | undefined)?.id;
          if (typeof id !== 'string' || id === '') {
            throw new ValidationError('Missing required field: id', { field: 'id' });
          }
          const repo = this.orm.repository<Record<string, unknown>>('post', 'publish_post');
          return repo.update(id, { status: "published" });
        }
      }
      "
    `);
  });
});
