/**
 * @module model/capability-semantics
 * Single source of truth for what a capability *does*: its operation kind,
 * the HTTP route that exposes it, and (for state changes) the field and value
 * it transitions to.
 *
 * Every consumer — `sysmara start`, the generated `server.ts`, implement-mode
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
  SystemSpecs,
} from '../types/index.js';

export type { CapabilityOperation, CapabilityHttpMethod, CapabilityRoute, CapabilityTransition };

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

/**
 * The fully resolved semantics of a capability.
 *
 * `origin` is `'spec'` when the capability declares `operation`, `route` or
 * `transition` explicitly (explicit fields always win), and `'inferred'`
 * when everything was derived from the capability name.
 */
export interface ResolvedCapability {
  operation: CapabilityOperation;
  route: CapabilityRoute;
  transition?: CapabilityTransition;
  origin: 'inferred' | 'spec';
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

function buildPath(shape: RouteShape | 'custom', cap: CapabilitySpec, verb: string): string {
  const base = resourceBasePath(cap);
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
 * win over inference. Missing pieces are inferred from {@link VERB_RULES};
 * when the declared operation disagrees with the verb rule, the route comes
 * from that operation's default shape instead.
 *
 * @param cap - The capability to resolve.
 * @param _specs - The surrounding system specs (reserved for entity-aware resolution).
 * @returns The resolved capability semantics.
 */
export function resolveCapability(
  cap: CapabilitySpec,
  _specs?: Pick<SystemSpecs, 'entities'>,
): ResolvedCapability {
  const matched = matchVerbRule(cap.name);
  const operation: CapabilityOperation =
    cap.operation ?? (cap.transition ? 'transition' : matched?.operation ?? 'custom');
  // Only use the verb rule when it agrees with the (possibly declared) operation.
  const rule = matched !== undefined && matched.operation === operation ? matched : undefined;

  const route: CapabilityRoute = cap.route
    ? { method: cap.route.method, path: cap.route.path }
    : {
        method: rule?.method ?? OPERATION_DEFAULTS[operation].method,
        path: buildPath(rule?.shape ?? OPERATION_DEFAULTS[operation].shape, cap, verbOf(cap.name)),
      };

  const explicit = cap.operation !== undefined || cap.route !== undefined || cap.transition !== undefined;
  const resolved: ResolvedCapability = { operation, route, origin: explicit ? 'spec' : 'inferred' };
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
 * Normalises a route path for collision detection: path parameters are
 * equivalent regardless of their name (`/posts/:id` ≡ `/posts/:postId`), and
 * a trailing slash is ignored.
 */
export function routeKey(route: CapabilityRoute): string {
  const path = route.path.replace(/:[^/]+/g, ':').replace(/\/+$/, '') || '/';
  return `${route.method} ${path}`;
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
