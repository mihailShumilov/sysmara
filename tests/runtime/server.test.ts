import { describe, it, expect, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import { DEFAULT_MAX_BODY_SIZE, SysmaraServer } from '../../src/runtime/server.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  SysmaraError,
  ValidationError,
} from '../../src/runtime/errors.js';

/** Sends a raw POST and resolves with the status and parsed JSON body (if any). */
function rawPost(
  port: number,
  path: string,
  body: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          resolve({ status: res.statusCode ?? 0, body: text ? (JSON.parse(text) as unknown) : null });
        });
      },
    );
    // The server may close the socket once it has answered 413
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') reject(err);
    });
    req.end(body);
  });
}

describe('SysmaraServer', () => {
  let server: SysmaraServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  it('starts listening on an ephemeral port and stops cleanly', async () => {
    server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    expect(server.getAddress()).toBeNull();
    await server.start();
    const addr = server.getAddress();
    expect(addr?.address).toBe('127.0.0.1');
    expect(addr?.port).toBeGreaterThan(0);
    await server.stop();
    expect(server.getAddress()).toBeNull();
    server = null;
  });

  it('responds to the health check with status ok and uptime', async () => {
    server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    await server.start();
    const addr = server.getAddress();
    if (!addr) throw new Error('server not listening');

    const res = await fetch(`http://127.0.0.1:${addr.port}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    const body = (await res.json()) as { status: string; uptime: number };
    expect(body).toEqual({ status: 'ok', uptime: expect.any(Number) });
    expect(Number.isInteger(body.uptime) && body.uptime >= 0).toBe(true);
  });

  it('registers routes after the two built-in routes', () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    server.get('/users', 'list_users', async () => ({ users: [] }));
    server.post('/users', 'create_user', async () => ({ created: true }));

    expect(server.getRouteSpecs()).toEqual([
      { method: 'GET', path: '/health', capability: 'system:health' },
      { method: 'GET', path: '/_sysmara/routes', capability: 'system:routes' },
      { method: 'GET', path: '/users', capability: 'list_users' },
      { method: 'POST', path: '/users', capability: 'create_user' },
    ]);
  });

  it('registers each HTTP verb shorthand with its method', () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    const handler = async (): Promise<null> => null;
    server.get('/items', 'list_items', handler)
      .post('/items', 'create_item', handler)
      .put('/items/:id', 'update_item', handler)
      .patch('/items/:id', 'patch_item', handler)
      .delete('/items/:id', 'delete_item', handler);

    expect(server.getRouteSpecs().slice(2).map((r) => `${r.method} ${r.path} ${r.capability}`)).toEqual([
      'GET /items list_items',
      'POST /items create_item',
      'PUT /items/:id update_item',
      'PATCH /items/:id patch_item',
      'DELETE /items/:id delete_item',
    ]);
  });

  it('runs shutdown handlers only when the server stops', async () => {
    server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    let calls = 0;
    server.onShutdown(async () => { calls++; });
    await server.start();
    expect(calls).toBe(0);
    await server.stop();
    expect(calls).toBe(1);
    server = null;
  });

  describe('request body size limit', () => {
    async function startEcho(options: { maxBodySize?: number } = {}): Promise<number> {
      server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error', ...options });
      server.post('/echo', 'echo', async (ctx) => ({ received: ctx.body }));
      await server.start();
      const addr = server.getAddress();
      if (!addr) throw new Error('server not listening');
      return addr.port;
    }

    it('defaults to 1 MiB', () => {
      expect(DEFAULT_MAX_BODY_SIZE).toBe(1024 * 1024);
    });

    it('accepts bodies within the limit', async () => {
      const port = await startEcho({ maxBodySize: 64 });
      const res = await rawPost(port, '/echo', JSON.stringify({ a: 1 }));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: { a: 1 } });
    });

    it('returns 413 when Content-Length exceeds the limit', async () => {
      const port = await startEcho({ maxBodySize: 16 });
      const res = await rawPost(port, '/echo', JSON.stringify({ data: 'x'.repeat(100) }));
      expect(res.status).toBe(413);
      expect(res.body).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE', capability: 'echo' } });
    });

    it('returns 413 for a chunked body that grows past the limit', async () => {
      const port = await startEcho({ maxBodySize: 16 });
      const res = await rawPost(port, '/echo', JSON.stringify({ data: 'x'.repeat(100) }), {
        'transfer-encoding': 'chunked',
      });
      expect(res.status).toBe(413);
    });

    it('rejects an invalid maxBodySize', () => {
      expect(() => new SysmaraServer({ maxBodySize: -1 })).toThrow(RangeError);
      expect(() => new SysmaraServer({ maxBodySize: Number.NaN })).toThrow(RangeError);
    });

    it('PayloadTooLargeError maps to 413', () => {
      const err = new PayloadTooLargeError(10);
      expect(err.statusCode).toBe(413);
      expect(err.code).toBe('PAYLOAD_TOO_LARGE');
      expect(err.details).toEqual({ limit: 10 });
    });
  });
});


describe('SysmaraServer request handling', () => {
  let server: SysmaraServer;
  let base: string;

  async function start(setup: (s: SysmaraServer) => void, options: ConstructorParameters<typeof SysmaraServer>[0] = {}): Promise<void> {
    server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error', ...options });
    setup(server);
    await server.start();
    const addr = server.getAddress();
    if (!addr) throw new Error('server not listening');
    base = `http://127.0.0.1:${addr.port}`;
  }

  afterEach(async () => {
    await server.stop();
    vi.restoreAllMocks();
  });

  async function json(res: Response): Promise<{ error?: { code: string; message: string; capability: string | null; details?: unknown } } & Record<string, unknown>> {
    return (await res.json()) as { error?: { code: string; message: string; capability: string | null } } & Record<string, unknown>;
  }

  it('answers 404 NOT_FOUND for an unknown path', async () => {
    await start(() => {});
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found', capability: null } });
  });

  it('answers 405 METHOD_NOT_ALLOWED listing the allowed methods', async () => {
    await start((s) => {
      s.get('/items/:id', 'get_item', async () => ({}));
      s.put('/items/:id', 'update_item', async () => ({}));
    });
    const res = await fetch(`${base}/items/1`, { method: 'DELETE' });
    expect(res.status).toBe(405);
    expect(await json(res)).toEqual({
      error: { code: 'METHOD_NOT_ALLOWED', message: 'Method DELETE not allowed. Allowed: GET, PUT', capability: null },
    });
  });

  it.each<[string, () => Error, number, string]>([
    ['NotFoundError', () => new NotFoundError('missing'), 404, 'NOT_FOUND'],
    ['ValidationError', () => new ValidationError('bad', { field: 'title' }), 400, 'VALIDATION_ERROR'],
    ['ForbiddenError', () => new ForbiddenError('nope'), 403, 'FORBIDDEN'],
    ['BadRequestError', () => new BadRequestError('bad'), 400, 'BAD_REQUEST'],
    ['custom SysmaraError', () => new SysmaraError('CONFLICT', 'taken', 409), 409, 'CONFLICT'],
  ])('maps a thrown %s to its status and code', async (_name, makeError, status, code) => {
    const err = makeError();
    await start((s) => s.get('/fail', 'fail_cap', async () => { throw err; }));
    const res = await fetch(`${base}/fail`);
    expect(res.status).toBe(status);
    const body = await json(res);
    expect(body.error).toMatchObject({ code, message: err.message, capability: 'fail_cap' });
  });

  it('includes error details when present', async () => {
    await start((s) => s.get('/fail', 'fail_cap', async () => { throw new ValidationError('bad', { field: 'title' }); }));
    const body = await json(await fetch(`${base}/fail`));
    expect(body.error?.details).toEqual({ field: 'title' });
  });

  it('maps an unexpected error to 500 INTERNAL_ERROR without leaking the message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start((s) => s.get('/boom', 'boom_cap', async () => { throw new Error('db password is hunter2'); }));
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', capability: 'boom_cap' } });
    const logged = String(consoleError.mock.calls[0]?.[0]);
    expect(logged).toContain('Unhandled error {"error":"db password is hunter2","method":"GET","path":"/boom","capability":"boom_cap","stack":"Error: db password is hunter2');
    expect(logged).toContain('server.test.ts');
  });

  it('logs the cause of an unexpected error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start((s) => s.get('/boom', 'boom_cap', async () => {
      throw new Error('query failed', { cause: new Error('connection reset') });
    }));
    expect((await fetch(`${base}/boom`)).status).toBe(500);
    expect(String(consoleError.mock.calls[0]?.[0])).toContain('"cause":"connection reset"');
  });

  it('logs a non-Error throw without stack', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start((s) => s.get('/boom', 'boom_cap', async () => { throw 'plain string'; }));
    expect((await fetch(`${base}/boom`)).status).toBe(500);
    const logged = String(consoleError.mock.calls[0]?.[0]);
    expect(logged).toContain('{"error":"plain string","method":"GET"');
    expect(logged).not.toContain('"stack"');
  });

  it.each([
    ['SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: user.role', 400, 'VALIDATION_ERROR'],
    ['23514', 'new row violates check constraint', 400, 'VALIDATION_ERROR'],
    ['ER_DUP_ENTRY', "Duplicate entry 'a' for key 'email'", 409, 'CONFLICT'],
    ['SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed', 409, 'CONFLICT'],
  ])('maps a database %s constraint error to %i %s', async (code, message, status, errorCode) => {
    await start((s) => s.post('/write', 'write_cap', async () => { throw Object.assign(new Error(message), { code }); }));
    const res = await fetch(`${base}/write`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(status);
    const body = await json(res);
    expect(body.error).toMatchObject({ code: errorCode, capability: 'write_cap' });
    expect(body.error?.message).not.toContain(message);
  });

  it('answers 400 BAD_REQUEST for an invalid JSON body', async () => {
    await start((s) => s.post('/echo', 'echo', async (ctx) => ctx.body));
    const res = await fetch(`${base}/echo`, { method: 'POST', body: '{not json' });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: { code: 'BAD_REQUEST', message: 'Invalid JSON body', capability: 'echo' } });
  });

  it('passes a null body for an empty POST', async () => {
    await start((s) => s.post('/echo', 'echo', async (ctx) => ({ body: ctx.body })));
    expect(await json(await fetch(`${base}/echo`, { method: 'POST' }))).toEqual({ body: null });
  });

  it('builds the handler context from params, decoded query and the actor extractor', async () => {
    await start(
      (s) => s.patch('/items/:id', 'patch_item', async (ctx) => ({ params: ctx.params, query: ctx.query, body: ctx.body, actor: ctx.actor, capability: ctx.capability })),
      { actorExtractor: async (req) => ({ id: String(req.headers['x-user']), roles: ['admin'], attributes: {} }) },
    );
    const res = await fetch(`${base}/items/42?q=a%20b&flag`, {
      method: 'PATCH',
      headers: { 'x-user': 'u1' },
      body: JSON.stringify({ done: true }),
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      params: { id: '42' },
      query: { q: 'a b', flag: '' },
      body: { done: true },
      actor: { id: 'u1', roles: ['admin'], attributes: {} },
      capability: 'patch_item',
    });
  });

  it('uses an anonymous actor by default', async () => {
    await start((s) => s.get('/me', 'me', async (ctx) => ctx.actor));
    expect(await json(await fetch(`${base}/me`))).toEqual({ id: 'anonymous', roles: [], attributes: {} });
  });

  it('serves the route list at /_sysmara/routes', async () => {
    await start((s) => s.delete('/items/:id', 'delete_item', async () => ({})));
    expect(await (await fetch(`${base}/_sysmara/routes`)).json()).toEqual([
      { method: 'GET', path: '/health', capability: 'system:health' },
      { method: 'GET', path: '/_sysmara/routes', capability: 'system:routes' },
      { method: 'DELETE', path: '/items/:id', capability: 'delete_item' },
    ]);
  });
});

describe('SysmaraServer lifecycle', () => {
  it('getAddress() is null before start and after stop', async () => {
    const server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    expect(server.getAddress()).toBeNull();
    await server.start();
    expect(server.getAddress()?.port).toBeGreaterThan(0);
    await server.stop();
    expect(server.getAddress()).toBeNull();
  });

  it('runs shutdown handlers in order and keeps going after one fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    const calls: string[] = [];
    server.onShutdown(async () => { calls.push('first'); throw new Error('close failed'); });
    server.onShutdown(async () => { calls.push('second'); });
    await server.start();
    await server.stop();
    expect(calls).toEqual(['first', 'second']);
    expect(String(consoleError.mock.calls[0]?.[0])).toContain('Shutdown handler error {"error":"close failed"}');
    consoleError.mockRestore();
  });

  it('removes its signal handlers on stop', async () => {
    const before = process.listenerCount('SIGINT');
    const server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    await server.start();
    await server.stop();
    expect(process.listenerCount('SIGINT')).toBe(before);
  });

  it('installs exactly one SIGINT and one SIGTERM listener while running, across restarts', async () => {
    const beforeInt = process.listenerCount('SIGINT');
    const beforeTerm = process.listenerCount('SIGTERM');
    const server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    for (let i = 0; i < 3; i++) {
      await server.start();
      expect(process.listenerCount('SIGINT')).toBe(beforeInt + 1);
      expect(process.listenerCount('SIGTERM')).toBe(beforeTerm + 1);
      await server.stop();
    }
    expect(process.listenerCount('SIGINT')).toBe(beforeInt);
    expect(process.listenerCount('SIGTERM')).toBe(beforeTerm);
  });

  it('stops the server when SIGTERM is emitted', async () => {
    const server = new SysmaraServer({ port: 0, host: '127.0.0.1', logLevel: 'error' });
    const stopped = new Promise<void>((resolve) => { server.onShutdown(async () => { resolve(); }); });
    await server.start();
    const listeners = process.listeners('SIGTERM');
    const ours = listeners[listeners.length - 1];
    expect(typeof ours).toBe('function');
    if (typeof ours === 'function') ours('SIGTERM');
    await stopped;
    await vi.waitFor(() => expect(server.getAddress()).toBeNull());
    expect(process.listeners('SIGTERM')).not.toContain(ours);
  });
});

describe('SysmaraServer with malformed URLs', () => {
  let server: SysmaraServer | null = null;
  const crashes: unknown[] = [];
  const onCrash = (err: unknown): void => {
    crashes.push(err);
  };

  afterEach(async () => {
    process.off('unhandledRejection', onCrash);
    crashes.length = 0;
    if (server) {
      await server.stop();
      server = null;
    }
  });

  async function startWith(setup: (s: SysmaraServer) => void = () => {}, actorThrows = false): Promise<string> {
    process.on('unhandledRejection', onCrash);
    server = new SysmaraServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      ...(actorThrows ? { actorExtractor: () => Promise.reject(new Error('auth backend down')) } : {}),
    });
    setup(server);
    await server.start();
    const addr = server.getAddress();
    if (!addr) throw new Error('no address');
    return `http://127.0.0.1:${addr.port}`;
  }

  it.each(['/health?x=%E0%A4%A', '/health?%ZZ=1', '/health?bad%'])(
    'GET %s answers 400 BAD_REQUEST and the server keeps running',
    async (path) => {
      const base = await startWith();
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('BAD_REQUEST');
      await new Promise((r) => setTimeout(r, 20));
      expect(crashes).toEqual([]);
      expect((await fetch(`${base}/health`)).status).toBe(200);
    },
  );

  it('a malformed escape in a path parameter answers 400 BAD_REQUEST', async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const base = await startWith((s) => s.get('/items/:id', 'get_item', handler));
    const res = await fetch(`${base}/items/%E0%A4%A`);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string; capability: unknown } };
    expect(json.error.code).toBe('BAD_REQUEST');
    expect(handler).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 20));
    expect(crashes).toEqual([]);
  });

  it('a failing actor extractor answers 500 instead of crashing', async () => {
    const base = await startWith(() => {}, true);
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(500);
    await new Promise((r) => setTimeout(r, 20));
    expect(crashes).toEqual([]);
  });
});
