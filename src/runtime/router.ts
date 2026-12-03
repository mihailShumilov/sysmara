/**
 * @module runtime/router
 * HTTP request router for the SysMARA runtime. Supports parameterized path
 * segments (e.g. `/users/:id`) and capability-based route metadata.
 * Routes are automatically sorted so that static paths match before dynamic ones.
 */

import type { HandlerContext } from '../types/index.js';
import { BadRequestError } from './errors.js';
import { normalizeRoutePath } from '../model/capability-semantics.js';

/**
 * Percent-decodes one URL component (a path parameter, query key or value).
 *
 * @param value - The raw component.
 * @returns The decoded text.
 * @throws BadRequestError (HTTP 400) when the component is not valid percent-encoding (e.g. `%E0%A4%A`).
 */
export function decodeUrlComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new BadRequestError('Malformed URL: invalid percent-encoding');
  }
}

/**
 * An async function that handles a matched HTTP request.
 * Receives a {@link HandlerContext} and returns a JSON-serializable response body.
 *
 * @param ctx - The handler context containing params, query, body, actor, and capability.
 * @returns A JSON-serializable value sent as the response body.
 */
export type Handler = (ctx: HandlerContext) => Promise<unknown>;

/**
 * A registered route entry in the router.
 *
 * @property method - Uppercase HTTP method (e.g. `'GET'`, `'POST'`).
 * @property path - The original path pattern (e.g. `'/users/:id'`).
 * @property pattern - Compiled RegExp used for URL matching.
 * @property paramNames - Ordered list of path parameter names extracted from the pattern.
 * @property capability - The SysMARA capability identifier required for this route.
 * @property handler - The function invoked when the route matches.
 */
export interface Route {
  method: string;
  path: string;
  pattern: RegExp;
  paramNames: string[];
  capability: string;
  handler: Handler;
}

/**
 * Parses a URL path pattern into a compiled regular expression and an ordered
 * list of parameter names. Segments prefixed with `:` (e.g. `:id`) become
 * named capture groups; all other segments are regex-escaped for literal matching.
 *
 * @param path - The URL path pattern to parse (e.g. `'/users/:id/posts'`).
 * @returns An object containing the compiled `pattern` RegExp and the extracted `paramNames` array.
 */
function parsePath(path: string): { pattern: RegExp; paramNames: string[] } {
  const paramNames: string[] = [];
  const segments = path.split('/');

  const regexParts = segments.map((segment) => {
    if (segment.startsWith(':')) {
      paramNames.push(segment.slice(1));
      return '([^\\/]+)';
    }
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });

  const pattern = new RegExp(`^${regexParts.join('\\/')}$`);
  return { pattern, paramNames };
}

/**
 * Computes a numeric specificity score for a route, used to sort routes so that
 * more specific (static) paths are matched before less specific (dynamic) ones.
 * Static routes (no parameters) return `0` (highest priority); dynamic routes
 * return their parameter count (higher count = lower priority).
 *
 * @param route - The route to compute specificity for.
 * @returns A non-negative integer where lower values indicate higher matching priority.
 */
function routeSpecificity(route: Route): number {
  // Static routes (no params) are most specific.
  // Among dynamic routes, more segments = more specific.
  if (route.paramNames.length === 0) {
    return 0;
  }
  return route.paramNames.length;
}

/** Routes registered for a single HTTP method. */
interface MethodBucket {
  /** Static routes keyed by their exact path; the first registration wins. */
  statics: Map<string, Route>;
  /** Parameterized routes in registration order. */
  dynamic: Route[];
  /** `dynamic` stably sorted by specificity, or `null` when it must be rebuilt. */
  sortedDynamic: Route[] | null;
}

/**
 * HTTP router that matches incoming requests against registered route patterns.
 * Supports parameterized path segments (`:param`) and sorts routes so that
 * static paths are matched before dynamic ones for deterministic resolution.
 *
 * Routes are bucketed per method. Static paths resolve through an exact-path
 * map; parameterized routes are tried in specificity order (fewer parameters
 * first, then registration order), sorted lazily once after changes.
 */
export class Router {
  /** All routes in registration order. */
  private routes: Route[] = [];
  /** `routes` stably sorted by specificity, or `null` when it must be rebuilt. */
  private sortedRoutes: Route[] | null = [];
  private buckets = new Map<string, MethodBucket>();

  /**
   * Registers a new route in the router.
   *
   * @param method - HTTP method (case-insensitive; stored uppercase).
   * @param path - URL path pattern, e.g. `'/users/:id'`. Segments prefixed with `:` become named parameters.
   * @param capability - The SysMARA capability identifier associated with this route.
   * @param handler - Async handler function invoked when the route matches.
   */
  add(method: string, path: string, capability: string, handler: Handler): void {
    // A trailing slash is ignored, on routes and requests alike (the routeKey rule).
    const normalized = normalizeRoutePath(path);
    const { pattern, paramNames } = parsePath(normalized);
    const route: Route = {
      method: method.toUpperCase(),
      path,
      pattern,
      paramNames,
      capability,
      handler,
    };
    this.routes.push(route);
    this.sortedRoutes = null;

    let bucket = this.buckets.get(route.method);
    if (!bucket) {
      bucket = { statics: new Map(), dynamic: [], sortedDynamic: [] };
      this.buckets.set(route.method, bucket);
    }
    if (paramNames.length === 0) {
      // A static pattern matches exactly its own path text, so an exact-path
      // lookup is equivalent to the regex. Earlier registrations take precedence.
      if (!bucket.statics.has(normalized)) bucket.statics.set(normalized, route);
    } else {
      bucket.dynamic.push(route);
      bucket.sortedDynamic = null;
    }
  }

  /**
   * Finds the first route matching the given HTTP method and URL path.
   * Query strings and trailing slashes are stripped before matching. Path parameters are extracted and URI-decoded.
   *
   * @throws BadRequestError (HTTP 400) when a matched path parameter is not valid percent-encoding.
   * @param method - HTTP method (case-insensitive).
   * @param url - Request URL path, optionally including a query string.
   * @returns The matched route and extracted path parameters, or `null` if no route matches.
   */
  match(method: string, url: string): { route: Route; params: Record<string, string> } | null {
    const bucket = this.buckets.get(method.toUpperCase());
    if (!bucket) return null;

    // Strip query string and trailing slashes for matching
    const pathPart = normalizeRoutePath(url.split('?')[0] ?? url);

    const staticRoute = bucket.statics.get(pathPart);
    if (staticRoute) return { route: staticRoute, params: {} };

    bucket.sortedDynamic ??= sortBySpecificity(bucket.dynamic);
    for (const route of bucket.sortedDynamic) {
      const m = route.pattern.exec(pathPart);
      if (m) {
        const params: Record<string, string> = {};
        for (let i = 0; i < route.paramNames.length; i++) {
          const name = route.paramNames[i];
          const value = m[i + 1];
          if (name !== undefined && value !== undefined) {
            params[name] = decodeUrlComponent(value);
          }
        }
        return { route, params };
      }
    }

    return null;
  }

  /**
   * Returns a shallow copy of all registered routes, static routes first, then
   * by parameter count, then in registration order.
   *
   * @returns An array of all registered {@link Route} entries.
   */
  getRoutes(): Route[] {
    this.sortedRoutes ??= sortBySpecificity(this.routes);
    return [...this.sortedRoutes];
  }
}

/** Returns a copy of `routes` stably sorted by {@link routeSpecificity}. */
function sortBySpecificity(routes: readonly Route[]): Route[] {
  return [...routes].sort((a, b) => routeSpecificity(a) - routeSpecificity(b));
}
