/**
 * @module model/capability-semantics
 * Single source of truth for what a capability *does*: its operation kind,
 * the HTTP route that exposes it, and (for state changes) the field and value
 * it transitions to.
 *
 * Every consumer — `sysmara start`, the generated wiring (`buildWiring`), implement-mode
 * scaffolding and `SysmaraORM.capability()` — resolves capabilities through
 * {@link resolveCapability}. Never re-derive verbs from capability names
 * elsewhere.
 *
 * Inference is driven by the ordered {@link VERB_RULES} table: the first rule
 * whose prefix (including its trailing underscore) matches the lower-cased
 * capability name wins. Capabilities that match no rule are `custom`.
 */

import type {
  CapabilitySpec,
  CapabilityHttpMethod,
  CapabilityOperation,
  CapabilityRoute,
  CapabilityTransition,
  EntitySpec,
  SystemSpecs,
} from '../types/index.js';

/**
 * Entity specs by name. Association resolution looks entities up by name; pass
 * one index (see {@link indexEntities}) to every {@link resolveCapability} call
 * of a run so resolving all capabilities stays linear in the spec size.
 */
export type EntityIndex = ReadonlyMap<string, Pick<EntitySpec, 'fields'>>;

/**
 * Indexes entity specs by name (the first spec wins for duplicate names, as a
 * linear search would).
 *
 * @param specs - The specs holding the entities.
 * @returns The entity index.
 */
export function indexEntities(specs: Pick<SystemSpecs, 'entities'>): EntityIndex {
  const index = new Map<string, Pick<EntitySpec, 'fields'>>();
  for (const entity of specs.entities) {
    if (!index.has(entity.name)) index.set(entity.name, entity);
  }
  return index;
}

/** All operation kinds, in a stable order. */
export const CAPABILITY_OPERATIONS: readonly CapabilityOperation[] = [
  'create',
  'read',
  'list',
  'update',
  'delete',
  'transition',
  'associate',
  'dissociate',
  'custom',
];

/** Where a resolved field came from: declared in the spec, or inferred from the capability name. */
export type SemanticsSource = 'spec' | 'inferred';

/**
 * Where each resolved field of a capability came from. Explicit spec fields
 * always win over inference.
 *
 * - `operation`: `'spec'` when the capability declares `operation`, or
 *   `transition` (which makes it a transition); inferred from the verb otherwise.
 * - `route`: `'spec'` when the capability declares `route`; inferred from the
 *   operation and entities otherwise (even when `operation` is declared).
 * - `transition`: `'spec'` when the capability declares `transition`; otherwise
 *   `'inferred'` (the value is inferred from the verb, or absent for other operations).
 */
export interface SemanticsOrigin {
  operation: SemanticsSource;
  route: SemanticsSource;
  transition: SemanticsSource;
}

/**
 * The fully resolved semantics of a capability. `origin` records, per field,
 * whether it was declared in the spec or inferred ({@link SemanticsOrigin}).
 */
export interface ResolvedCapability {
  operation: CapabilityOperation;
  route: CapabilityRoute;
  transition?: CapabilityTransition;
  /** For associate/dissociate: the owning and link entities (see {@link resolveAssociation}). */
  association?: CapabilityAssociation;
  /**
   * The route parameter naming the target record (see {@link resolveIdParam}):
   * `id` for inferred routes; absent when the route has none.
   */
  idParam?: string;
  origin: SemanticsOrigin;
}

/**
 * The entities an associate/dissociate capability works with.
 *
 * - `owner`: the entity whose record the route `:id` names, which is loaded as
 *   `resource` for policies and gives the route its base path (`tag_post` →
 *   `/posts/:id/tag`).
 * - `link`: the entity whose rows the capability creates or deletes (the
 *   join entity, e.g. `post_tag`). Equal to `owner` for single-entity capabilities.
 */
export interface CapabilityAssociation {
  owner: string;
  link: string;
}

/**
 * Shape of the route a rule produces:
 * - `collection`        → `/<plural>`
 * - `item`              → `/<plural>/:id`
 * - `item-verb`         → `/<plural>/:id/<verb>`
 */
export type RouteShape = 'collection' | 'item' | 'item-verb';

/** One row of the verb-inference table. */
export interface VerbRule {
  /** Name prefixes (lower-case, WITH trailing underscore) that select this rule. */
  prefixes: readonly string[];
  operation: Exclude<CapabilityOperation, 'custom'>;
  method: CapabilityHttpMethod;
  shape: RouteShape;
  /** Target value of the transitioned field, for `transition` rules. */
  to?: string;
}

/** Field written by inferred transitions. */
export const DEFAULT_TRANSITION_FIELD = 'status';

/** Builds a transition rule for a single verb. */
function transitionRule(verb: string, to: string): VerbRule {
  return { prefixes: [`${verb}_`], operation: 'transition', method: 'PATCH', shape: 'item-verb', to };
}

/** Builds an association/dissociation rule for a single verb. */
function associationRule(verb: string, operation: 'associate' | 'dissociate'): VerbRule {
  return { prefixes: [`${verb}_`], operation, method: 'POST', shape: 'item-verb' };
}

/**
 * The ordered verb-inference table. Order matters: `get_all_` must precede
 * `get_`, and the CRUD rules precede the transition and association verbs.
 */
export const VERB_RULES: readonly VerbRule[] = [
  { prefixes: ['create_', 'add_', 'register_'], operation: 'create', method: 'POST', shape: 'collection' },
  { prefixes: ['list_', 'get_all_', 'search_'], operation: 'list', method: 'GET', shape: 'collection' },
  { prefixes: ['get_', 'find_', 'fetch_'], operation: 'read', method: 'GET', shape: 'item' },
  { prefixes: ['update_', 'edit_', 'modify_'], operation: 'update', method: 'PUT', shape: 'item' },
  { prefixes: ['delete_', 'remove_', 'deactivate_'], operation: 'delete', method: 'DELETE', shape: 'item' },

  // Status transitions → PATCH /<plural>/:id/<verb>
  transitionRule('publish', 'published'),
  transitionRule('archive', 'archived'),
  transitionRule('approve', 'approved'),
  transitionRule('reject', 'rejected'),
  transitionRule('submit', 'submitted'),
  transitionRule('moderate', 'moderated'),
  transitionRule('flag', 'flagged'),
  transitionRule('unflag', 'approved'),
  transitionRule('suspend', 'suspended'),
  transitionRule('activate', 'active'),
  transitionRule('close', 'closed'),
  transitionRule('reopen', 'open'),
  transitionRule('cancel', 'cancelled'),
  transitionRule('verify', 'verified'),
  transitionRule('complete', 'completed'),
  transitionRule('assign', 'assigned'),
  transitionRule('block', 'blocked'),
  transitionRule('unblock', 'active'),
  transitionRule('ban', 'banned'),
  transitionRule('unban', 'active'),
  transitionRule('lock', 'locked'),
  transitionRule('unlock', 'unlocked'),
  transitionRule('pin', 'pinned'),
  transitionRule('unpin', 'unpinned'),
  transitionRule('feature', 'featured'),
  transitionRule('unfeature', 'unfeatured'),
  transitionRule('hide', 'hidden'),
  transitionRule('unhide', 'visible'),

  // Associations → POST /<plural>/:id/<verb>
  associationRule('tag', 'associate'),
  associationRule('link', 'associate'),
  associationRule('invite', 'associate'),
  associationRule('untag', 'dissociate'),
  associationRule('unlink', 'dissociate'),
  associationRule('kick', 'dissociate'),
];

/** Default method/shape per operation (used for operations without a verb rule). */
const OPERATION_DEFAULTS: Record<CapabilityOperation, { method: CapabilityHttpMethod; shape: RouteShape | 'custom' }> = {
  create: { method: 'POST', shape: 'collection' },
  list: { method: 'GET', shape: 'collection' },
  read: { method: 'GET', shape: 'item' },
  update: { method: 'PUT', shape: 'item' },
  delete: { method: 'DELETE', shape: 'item' },
  transition: { method: 'PATCH', shape: 'item-verb' },
  associate: { method: 'POST', shape: 'item-verb' },
  dissociate: { method: 'POST', shape: 'item-verb' },
  custom: { method: 'POST', shape: 'custom' },
};

/** The rule matching a capability name, or `undefined` for custom capabilities. */
export function matchVerbRule(name: string): VerbRule | undefined {
  const lower = name.toLowerCase();
  return VERB_RULES.find((rule) => rule.prefixes.some((p) => lower.startsWith(p)));
}

/** Naive pluralisation used for resource paths (`post` → `posts`, `status` → `status`). */
export function pluralizeResource(entity: string): string {
  return entity.endsWith('s') ? entity : `${entity}s`;
}

/** Whether `name` embeds `other` as a whole `_`-separated part (`post_tag` embeds `post` and `tag`). */
function embedsEntity(name: string, other: string): boolean {
  return name.startsWith(`${other}_`) || name.endsWith(`_${other}`) || name.includes(`_${other}_`);
}

/** Whether entity `name` refers to `other`: by name (`post_tag` → `post`) or by a `<other>_id` field. */
function refersTo(name: string, other: string, index: EntityIndex | undefined): boolean {
  if (embedsEntity(name, other)) return true;
  const spec = index?.get(name);
  return spec !== undefined && spec.fields.some((f) => f.name === `${other}_id`);
}

/** A join entity refers to at least two of the capability's other entities. */
function isJoinEntity(name: string, entities: readonly string[], index: EntityIndex | undefined): boolean {
  return entities.filter((other) => other !== name && refersTo(name, other, index)).length >= 2;
}

/**
 * Resolves the owning and link entities of an association capability.
 *
 * Owner, in order of preference:
 * 1. the entity named by the capability's subject — the part after the verb
 *    (`tag_post` → `post`, also `tag_posts`); the longest entity prefixing the
 *    subject otherwise (`tag_post_with_label` → `post`);
 * 2. the first entity that refers to none of the capability's other entities
 *    (by name, `post_tag` → `post`, or by a `<entity>_id` field);
 * 3. the first entity that is not a join entity (one referring to two or more
 *    of the others);
 * 4. the first entity.
 *
 * Link: a join entity among the others, else one referring to the owner, else
 * the first other entity, else the owner itself.
 *
 * @param cap - The capability (normally an associate/dissociate one).
 * @param specs - Entity specs, used to detect join entities by their `*_id` fields.
 * @param entityIndex - The entities of `specs` by name ({@link indexEntities}); built on demand when omitted.
 * @returns The owner and link entities, or `undefined` when the capability has no entities.
 */
export function resolveAssociation(
  cap: Pick<CapabilitySpec, 'name' | 'entities'>,
  specs?: Pick<SystemSpecs, 'entities'>,
  entityIndex?: EntityIndex,
): CapabilityAssociation | undefined {
  const entities = cap.entities;
  const [first] = entities;
  if (first === undefined) return undefined;
  const index = entityIndex ?? (specs === undefined ? undefined : indexEntities(specs));

  const lower = cap.name.toLowerCase();
  const prefix = matchVerbRule(lower)?.prefixes.find((p) => lower.startsWith(p)) ?? `${verbOf(lower)}_`;
  const subject = lower.slice(prefix.length);
  const named =
    entities.find((e) => e === subject || pluralizeResource(e) === subject) ??
    [...entities].sort((a, b) => b.length - a.length).find((e) => subject.startsWith(`${e}_`));
  const owner =
    named ??
    entities.find((e) => !entities.some((other) => other !== e && refersTo(e, other, index))) ??
    entities.find((e) => !isJoinEntity(e, entities, index)) ??
    first;

  const others = entities.filter((e) => e !== owner);
  const link =
    others.find((e) => isJoinEntity(e, entities, index)) ??
    others.find((e) => refersTo(e, owner, index)) ??
    others[0] ??
    owner;
  return { owner, link };
}

/** The collection path for a capability: `/<plural of first entity>` (or `/resources`). */
export function resourceBasePath(cap: Pick<CapabilitySpec, 'entities'>): string {
  return `/${pluralizeResource(cap.entities[0] ?? 'resource')}`;
}

/** The verb segment of a capability name (`publish_post` → `publish`). */
function verbOf(name: string): string {
  return name.toLowerCase().split('_')[0] ?? name.toLowerCase();
}

/** The fallback route for custom capabilities: `POST /<name-with-dashes>`. */
function customPath(name: string): string {
  return `/${name.toLowerCase().replace(/_/g, '-')}`;
}

function buildPath(shape: RouteShape | 'custom', cap: CapabilitySpec, verb: string, owner?: string): string {
  const base = owner === undefined ? resourceBasePath(cap) : `/${pluralizeResource(owner)}`;
  switch (shape) {
    case 'collection':
      return base;
    case 'item':
      return `${base}/:id`;
    case 'item-verb':
      return `${base}/:id/${verb}`;
    case 'custom':
      return customPath(cap.name);
  }
}

/** The `:param` names of a route path, in order. */
export function routeParams(path: string): string[] {
  return path
    .split('/')
    .filter((segment) => segment.startsWith(':') && segment.length > 1)
    .map((segment) => segment.slice(1));
}

/**
 * The route parameter that names the record a capability targets:
 * 1. `:id` when present;
 * 2. the only parameter, when the route has exactly one (`/p/:slug`);
 * 3. `:<entity>_id` for the target entity (`/orgs/:org_id/posts/:post_id` → `post_id`).
 *
 * `undefined` when the route has no parameter, or several and none of them
 * qualifies — the handlers then fall back to a body `id`, and diagnostic AX704
 * flags record operations in that situation.
 *
 * @param path - The route path.
 * @param entity - The target entity (the owner for associations).
 * @returns The parameter name, or `undefined`.
 */
export function resolveIdParam(path: string, entity: string | undefined): string | undefined {
  const params = routeParams(path);
  if (params.includes('id')) return 'id';
  if (params.length === 1) return params[0];
  const named = entity === undefined ? undefined : `${entity}_id`;
  return named !== undefined && params.includes(named) ? named : undefined;
}

/** Target value for an inferred transition (`submit_x_for_review` → `in_review`). */
function inferTransitionTarget(name: string, rule: VerbRule | undefined): string {
  const lower = name.toLowerCase();
  if (lower.startsWith('submit_') && lower.includes('_for_review')) return 'in_review';
  return rule?.to ?? 'updated';
}

/**
 * Resolves the operation, route and transition of a capability.
 *
 * Explicit `operation`, `route` and `transition` fields on the capability spec
 * win over inference. The route's id parameter is resolved by {@link resolveIdParam}. Missing pieces are inferred from {@link VERB_RULES};
 * when the declared operation disagrees with the verb rule, the route comes
 * from that operation's default shape instead.
 *
 * @param cap - The capability to resolve.
 * @param specs - The surrounding system specs (entity fields help detect join entities for associations).
 * @param entityIndex - The entities of `specs` by name ({@link indexEntities}). Pass one index when
 *   resolving many capabilities; it is built on demand (associations only) when omitted.
 * @returns The resolved capability semantics.
 */
export function resolveCapability(
  cap: CapabilitySpec,
  specs?: Pick<SystemSpecs, 'entities'>,
  entityIndex?: EntityIndex,
): ResolvedCapability {
  const matched = matchVerbRule(cap.name);
  const operation: CapabilityOperation =
    cap.operation ?? (cap.transition ? 'transition' : matched?.operation ?? 'custom');
  // Only use the verb rule when it agrees with the (possibly declared) operation.
  const rule = matched !== undefined && matched.operation === operation ? matched : undefined;
  // Associations route under (and authorize against) their owning entity, not the join entity.
  const association =
    operation === 'associate' || operation === 'dissociate' ? resolveAssociation(cap, specs, entityIndex) : undefined;

  const route: CapabilityRoute = cap.route
    ? { method: cap.route.method, path: cap.route.path }
    : {
        method: rule?.method ?? OPERATION_DEFAULTS[operation].method,
        path: buildPath(rule?.shape ?? OPERATION_DEFAULTS[operation].shape, cap, verbOf(cap.name), association?.owner),
      };

  const origin: SemanticsOrigin = {
    operation: cap.operation !== undefined || cap.transition !== undefined ? 'spec' : 'inferred',
    route: cap.route !== undefined ? 'spec' : 'inferred',
    transition: cap.transition !== undefined ? 'spec' : 'inferred',
  };
  const resolved: ResolvedCapability = { operation, route, origin };
  if (association !== undefined) resolved.association = association;
  const idParam = resolveIdParam(route.path, association?.owner ?? cap.entities[0]);
  if (idParam !== undefined) resolved.idParam = idParam;
  if (operation === 'transition') {
    resolved.transition = cap.transition
      ? { field: cap.transition.field, to: cap.transition.to }
      : { field: DEFAULT_TRANSITION_FIELD, to: inferTransitionTarget(cap.name, rule) };
  }
  return resolved;
}

/**
 * Whether a transition target can be determined for a capability: either it
 * declares `transition`, or its name matches a transition verb rule.
 */
export function hasTransitionTarget(cap: CapabilitySpec): boolean {
  return cap.transition !== undefined || matchVerbRule(cap.name)?.operation === 'transition';
}

/**
 * Removes trailing slashes from a route or request path (`/posts/` → `/posts`);
 * the root path stays `/`. The single trailing-slash rule shared by the
 * router (runtime/router.ts) and {@link routeKey}.
 */
export function normalizeRoutePath(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

/**
 * Normalises a route path for collision detection: path parameters are
 * equivalent regardless of their name (`/posts/:id` ≡ `/posts/:postId`), and
 * a trailing slash is ignored ({@link normalizeRoutePath}, as the router does).
 */
export function routeKey(route: CapabilityRoute): string {
  return `${route.method} ${normalizeRoutePath(route.path.replace(/:[^/]+/g, ':'))}`;
}

/** Maps a capability operation to the SQL operation it performs. */
export function sqlOperationOf(operation: CapabilityOperation): 'insert' | 'select' | 'update' | 'delete' {
  switch (operation) {
    case 'create':
    case 'associate':
      return 'insert';
    case 'update':
    case 'transition':
      return 'update';
    case 'delete':
    case 'dissociate':
      return 'delete';
    case 'read':
    case 'list':
    case 'custom':
      return 'select';
  }
}
