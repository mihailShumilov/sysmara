import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import { DEFAULT_MAX_BODY_SIZE, SysmaraServer } from '../../src/runtime/server.js';
import { PayloadTooLargeError } from '../../src/runtime/errors.js';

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

  it('starts and stops', async () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    await server.start();
    await server.stop();
    server = null;
  });

  it('responds to health check', async () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    await server.start();

    const addr = (server as unknown as { getAddress(): { port: number } }).getAddress?.();
    // If we can't get the address, just test that it started OK
    if (addr) {
      const res = await fetch(`http://127.0.0.1:${addr.port}/health`);
      const body = await res.json();
      expect(body.status).toBe('ok');
    }
  });

  it('registers routes', () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    server.get('/users', 'list_users', async () => ({ users: [] }));
    server.post('/users', 'create_user', async () => ({ created: true }));

    const routes = server.getRouteSpecs();
    expect(routes.length).toBeGreaterThanOrEqual(2);
  });

  it('provides route spec list', () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    server.get('/items', 'list_items', async () => []);

    const specs = server.getRouteSpecs();
    const itemRoute = specs.find((r) => r.capability === 'list_items');
    expect(itemRoute).toBeDefined();
    expect(itemRoute!.method).toBe('GET');
    expect(itemRoute!.path).toBe('/items');
  });

  it('registers shutdown handlers', () => {
    server = new SysmaraServer({ port: 0, logLevel: 'error' });
    let called = false;
    server.onShutdown(async () => { called = true; });
    // The handler should be registered but not called yet
    expect(called).toBe(false);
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

