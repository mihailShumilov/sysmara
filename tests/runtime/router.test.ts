import { describe, it, expect } from 'vitest';
import { Router } from '../../src/runtime/router.js';
import { scalingRatio, LINEAR_SCALING_BOUND } from '../helpers/scaling.js';
import { BadRequestError } from '../../src/runtime/errors.js';
import type { HandlerContext } from '../../src/types/index.js';

const dummyHandler = async (_ctx: HandlerContext) => ({ ok: true });

describe('Router', () => {
  it('matches a static GET route', () => {
    const router = new Router();
    router.add('GET', '/health', 'health_check', dummyHandler);

    const result = router.match('GET', '/health');
    expect(result).not.toBeNull();
    expect(result?.route.capability).toBe('health_check');
    expect(result?.params).toEqual({});
  });

  it('matches a parameterized route', () => {
    const router = new Router();
    router.add('GET', '/users/:id', 'get_user', dummyHandler);

    const result = router.match('GET', '/users/123');
    expect(result).not.toBeNull();
    expect(result?.route.capability).toBe('get_user');
    expect(result?.params).toEqual({ id: '123' });
  });

  it('matches multiple params', () => {
    const router = new Router();
    router.add('GET', '/users/:userId/posts/:postId', 'get_user_post', dummyHandler);

    const result = router.match('GET', '/users/42/posts/99');
    expect(result).not.toBeNull();
    expect(result?.params).toEqual({ userId: '42', postId: '99' });
  });

  it('returns null for non-matching path', () => {
    const router = new Router();
    router.add('GET', '/users', 'list_users', dummyHandler);

    const result = router.match('GET', '/orders');
    expect(result).toBeNull();
  });

  it('returns null for non-matching method', () => {
    const router = new Router();
    router.add('GET', '/users', 'list_users', dummyHandler);

    const result = router.match('POST', '/users');
    expect(result).toBeNull();
  });

  it('strips query string for matching', () => {
    const router = new Router();
    router.add('GET', '/users', 'list_users', dummyHandler);

    const result = router.match('GET', '/users?page=1&limit=10');
    expect(result).not.toBeNull();
    expect(result?.route.capability).toBe('list_users');
  });

  it('is case-insensitive for methods', () => {
    const router = new Router();
    router.add('GET', '/users', 'list_users', dummyHandler);

    const result = router.match('get', '/users');
    expect(result).not.toBeNull();
  });

  it('lists all routes', () => {
    const router = new Router();
    router.add('GET', '/users', 'list_users', dummyHandler);
    router.add('POST', '/users', 'create_user', dummyHandler);

    const routes = router.getRoutes();
    expect(routes).toHaveLength(2);
  });

  it('prefers static routes over parameterized', () => {
    const router = new Router();
    router.add('GET', '/users/:id', 'get_user', dummyHandler);
    router.add('GET', '/users/me', 'get_current_user', dummyHandler);

    const result = router.match('GET', '/users/me');
    expect(result).not.toBeNull();
    expect(result?.route.capability).toBe('get_current_user');
  });

  describe('precedence and edge cases', () => {
    const capOf = (router: Router, method: string, url: string) => router.match(method, url)?.route.capability ?? null;

    it('prefers fewer path parameters regardless of registration order', () => {
      const router = new Router();
      router.add('GET', '/a/:x/:y', 'two', dummyHandler);
      router.add('GET', '/a/:x/c', 'one', dummyHandler);
      expect(capOf(router, 'GET', '/a/1/c')).toBe('one');
      expect(capOf(router, 'GET', '/a/1/d')).toBe('two');
    });

    it('uses registration order among routes with the same parameter count', () => {
      const router = new Router();
      router.add('GET', '/a/:x/b', 'first', dummyHandler);
      router.add('GET', '/a/b/:y', 'second', dummyHandler);
      expect(capOf(router, 'GET', '/a/b/b')).toBe('first');
    });

    it('keeps the first registration for a duplicate method and path', () => {
      const router = new Router();
      router.add('GET', '/dup', 'first', dummyHandler);
      router.add('get', '/dup', 'second', dummyHandler);
      router.add('GET', '/dup/:id', 'p-first', dummyHandler);
      router.add('GET', '/dup/:id', 'p-second', dummyHandler);
      expect(capOf(router, 'GET', '/dup')).toBe('first');
      expect(capOf(router, 'GET', '/dup/1')).toBe('p-first');
    });

    it('keeps routes for different methods on the same path separate', () => {
      const router = new Router();
      router.add('GET', '/items', 'list', dummyHandler);
      router.add('POST', '/items', 'create', dummyHandler);
      router.add('put', '/items/:id', 'update', dummyHandler);
      expect(capOf(router, 'POST', '/items')).toBe('create');
      expect(capOf(router, 'PUT', '/items/1')).toBe('update');
      expect(capOf(router, 'GET', '/items/1')).toBeNull();
      expect(capOf(router, 'PATCH', '/items')).toBeNull();
    });

    it('matches static paths literally and exactly', () => {
      const router = new Router();
      router.add('GET', '/a.b', 'dot', dummyHandler);
      router.add('GET', '/v1/(x)+', 'regexy', dummyHandler);
      router.add('GET', '/users/', 'slash', dummyHandler);
      expect(capOf(router, 'GET', '/a.b')).toBe('dot');
      expect(capOf(router, 'GET', '/axb')).toBeNull();
      expect(capOf(router, 'GET', '/v1/(x)+')).toBe('regexy');
      // A trailing slash is ignored on routes and requests (the routeKey rule)
      expect(capOf(router, 'GET', '/users/')).toBe('slash');
      expect(capOf(router, 'GET', '/users')).toBe('slash');
      expect(capOf(router, 'GET', '/a.b/')).toBe('dot');
    });

    it('requires a non-empty value for each parameter', () => {
      const router = new Router();
      router.add('GET', '/users/:id', 'get', dummyHandler);
      expect(capOf(router, 'GET', '/users/')).toBeNull();
      expect(capOf(router, 'GET', '/users/1/extra')).toBeNull();
    });

    it('URI-decodes parameters and throws BadRequestError on malformed encoding', () => {
      const router = new Router();
      router.add('GET', '/files/:name', 'file', dummyHandler);
      router.add('GET', '/static%20path', 'static', dummyHandler);
      expect(router.match('GET', '/files/a%20b')?.params).toEqual({ name: 'a b' });
      expect(capOf(router, 'GET', '/static%20path')).toBe('static');
      expect(() => router.match('GET', '/files/%E0%A4%A')).toThrow(BadRequestError);
    });

    it('strips the query string before matching static routes', () => {
      const router = new Router();
      router.add('GET', '/search', 'search', dummyHandler);
      expect(capOf(router, 'GET', '/search?q=1?x')).toBe('search');
    });

    it('lists routes static-first, then by parameter count, then registration order', () => {
      const router = new Router();
      router.add('GET', '/b/:x/:y', 'two', dummyHandler);
      router.add('POST', '/a/:x', 'one-a', dummyHandler);
      router.add('GET', '/static', 'static-a', dummyHandler);
      router.add('GET', '/c/:x', 'one-b', dummyHandler);
      router.add('DELETE', '/other', 'static-b', dummyHandler);
      expect(router.getRoutes().map((r) => r.capability)).toEqual(['static-a', 'static-b', 'one-a', 'one-b', 'two']);
      router.add('GET', '/later', 'static-c', dummyHandler);
      expect(router.getRoutes().map((r) => r.capability)).toEqual([
        'static-a', 'static-b', 'static-c', 'one-a', 'one-b', 'two',
      ]);
    });

    it('matches routes added after earlier lookups', () => {
      const router = new Router();
      router.add('GET', '/x/:id', 'dyn', dummyHandler);
      expect(capOf(router, 'GET', '/x/me')).toBe('dyn');
      router.add('GET', '/x/me', 'static', dummyHandler);
      expect(capOf(router, 'GET', '/x/me')).toBe('static');
      router.add('GET', '/y/:a/:b', 'two', dummyHandler);
      router.add('GET', '/y/:a/z', 'one', dummyHandler);
      expect(capOf(router, 'GET', '/y/1/z')).toBe('one');
    });
  });

  it('registers and resolves many static routes in linear time', () => {
    // Regression guard: re-sorting on every add() and scanning every route per
    // lookup was quadratic. Compare t(4n) with t(n) rather than an absolute time.
    const registerAndMatch = (n: number): Router => {
      const router = new Router();
      for (let i = 0; i < n; i++) router.add('GET', `/r${i}`, `cap${i}`, dummyHandler);
      for (let i = 0; i < n; i++) router.match('GET', `/r${i}`);
      return router;
    };
    const router = registerAndMatch(500);
    for (let i = 0; i < 500; i++) expect(router.match('GET', `/r${i}`)?.route.capability).toBe(`cap${i}`);
    expect(scalingRatio((n) => () => registerAndMatch(n), 5000)).toBeLessThan(LINEAR_SCALING_BOUND);
  });
});

describe('Router with malformed escapes', () => {
  it('throws BadRequestError for a parameter that is not valid percent-encoding', () => {
    const router = new Router();
    router.add('GET', '/items/:id', 'get_item', async () => null);
    expect(() => router.match('GET', '/items/%E0%A4%A')).toThrow(BadRequestError);
    expect(router.match('GET', '/items/a%20b')?.params).toEqual({ id: 'a b' });
  });
});

describe('Router trailing slashes', () => {
  it('ignores a trailing slash on both the route and the request (the routeKey rule)', () => {
    const router = new Router();
    router.add('GET', '/posts', 'list', dummyHandler);
    router.add('GET', '/tags/', 'tags', dummyHandler);
    router.add('GET', '/posts/:id/', 'get', dummyHandler);
    expect(router.match('GET', '/posts/')?.route.capability).toBe('list');
    expect(router.match('GET', '/posts')?.route.capability).toBe('list');
    expect(router.match('GET', '/tags')?.route.capability).toBe('tags');
    expect(router.match('GET', '/posts/p1')?.params).toEqual({ id: 'p1' });
    expect(router.match('GET', '/posts/p1/')?.params).toEqual({ id: 'p1' });
    expect(router.match('GET', '/')).toBeNull();
  });

  it('keeps the root path', () => {
    const router = new Router();
    router.add('GET', '/', 'root', dummyHandler);
    expect(router.match('GET', '/')?.route.capability).toBe('root');
  });
});
