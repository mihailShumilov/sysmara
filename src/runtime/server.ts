/**
 * @module runtime/server
 * HTTP server for the SysMARA runtime. Provides a capability-aware request
 * pipeline that extracts actors, routes requests, parses JSON bodies, and
 * returns structured error responses.
 */

import * as http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ActorContext, HandlerContext, RouteSpec } from '../types/index.js';
import { Router, decodeUrlComponent } from './router.js';
import type { Handler } from './router.js';
import { PayloadTooLargeError, SysmaraError } from './errors.js';
import { constraintViolationError } from './constraint-errors.js';
import { Logger } from './logger.js';
import type { LogLevel } from './logger.js';

/**
 * Configuration options for creating a {@link SysmaraServer}.
 *
 * @property port - TCP port to listen on. Defaults to `3000`.
 * @property host - Network interface to bind to. Defaults to `'0.0.0.0'`.
 * @property logLevel - Minimum log severity level. Defaults to `'info'`.
 * @property actorExtractor - Async function that extracts an {@link ActorContext} from each incoming request. Defaults to returning an anonymous actor.
 * @property maxBodySize - Maximum accepted request body size in bytes. Larger bodies are rejected with HTTP 413. Defaults to {@link DEFAULT_MAX_BODY_SIZE} (1 MiB).
 */
export interface ServerOptions {
  port?: number;
  host?: string;
  logLevel?: LogLevel;
  actorExtractor?: (req: IncomingMessage) => Promise<ActorContext>;
  maxBodySize?: number;
}

/** Default maximum request body size: 1 MiB. */
export const DEFAULT_MAX_BODY_SIZE = 1024 * 1024;

/** Internal type that makes all {@link ServerOptions} properties required, used after defaults are applied. */
type RequiredServerOptions = Required<ServerOptions>;

const DEFAULT_ACTOR: ActorContext = {
  id: 'anonymous',
  roles: [],
  attributes: {},
};

/**
 * Default actor extractor that returns a shallow copy of the anonymous actor
 * context (id `'anonymous'`, no roles, no attributes) for every request.
 *
 * @param _req - The incoming HTTP request (unused).
 * @returns A promise resolving to a default anonymous {@link ActorContext}.
 */
function defaultActorExtractor(_req: IncomingMessage): Promise<ActorContext> {
  return Promise.resolve({ ...DEFAULT_ACTOR });
}

/**
 * Parses a URL query string into a key-value record. Keys and values are
 * URI-decoded. Pairs without an `=` sign are treated as keys with an empty
 * string value. An empty input string returns an empty record.
 *
 * @param qs - The raw query string (without the leading `?`).
 * @returns A record mapping each decoded key to its decoded value.
 * @throws BadRequestError (HTTP 400) when a key or value is not valid percent-encoding.
 */
function parseQueryString(qs: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (qs === '') {
    return result;
  }
  for (const pair of qs.split('&')) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) {
      result[decodeUrlComponent(pair)] = '';
    } else {
      const key = decodeUrlComponent(pair.slice(0, eqIndex));
      const value = decodeUrlComponent(pair.slice(eqIndex + 1));
      result[key] = value;
    }
  }
  return result;
}

/**
 * Reads the full request body from an incoming HTTP message and returns it
 * as a UTF-8 string. Collects data chunks and concatenates them once the
 * stream ends. Rejects the promise if a stream error occurs or the body
 * exceeds `maxBytes` (checked against `Content-Length` up front and against
 * the bytes actually received); on overflow, reading stops immediately.
 *
 * @param req - The incoming HTTP request to read the body from.
 * @param maxBytes - Maximum number of body bytes to accept.
 * @returns A promise that resolves to the complete request body as a string.
 * @throws PayloadTooLargeError when the body exceeds `maxBytes`.
 */
function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(new PayloadTooLargeError(maxBytes));
      return;
    }

    const chunks: Buffer[] = [];
    let received = 0;
    const onData = (chunk: Buffer): void => {
      received += chunk.length;
      if (received > maxBytes) {
        req.off('data', onData);
        req.pause();
        chunks.length = 0;
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });
    req.on('error', reject);
  });
}

/**
 * Sends a JSON response by serializing the given data, setting the
 * `Content-Type` to `application/json` and `Content-Length` headers,
 * and ending the response stream.
 *
 * @param res - The server response object to write to.
 * @param statusCode - The HTTP status code to send.
 * @param data - The value to JSON-serialize as the response body.
 */
function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * The SysMARA HTTP server. Wraps Node.js `http.Server` with capability-based
 * routing, actor extraction, JSON body parsing, and structured error handling.
 *
 * Built-in routes:
 * - `GET /health` — Returns server health status and uptime.
 * - `GET /_sysmara/routes` — Lists all registered routes.
 *
 * @example
 * ```ts
 * const server = new SysmaraServer({ port: 8080 });
 * server.get('/users/:id', 'user:read', async (ctx) => {
 *   return { id: ctx.params.id };
 * });
 * await server.start();
 * ```
 */
export class SysmaraServer {
  private server: http.Server | null = null;
  private readonly router: Router;
  private readonly options: RequiredServerOptions;
  private readonly shutdownHandlers: Array<() => Promise<void>> = [];
  /** SIGINT/SIGTERM listener installed by {@link start}; removed by {@link stop}. */
  private signalHandler: (() => void) | null = null;
  private readonly logger: Logger;
  private readonly startTime: number;

  /**
   * Creates a new SysmaraServer instance with the given options.
   *
   * @param options - Server configuration. All fields are optional and have sensible defaults.
   */
  constructor(options?: ServerOptions) {
    const maxBodySize = options?.maxBodySize ?? DEFAULT_MAX_BODY_SIZE;
    if (Number.isNaN(maxBodySize) || maxBodySize < 0) {
      throw new RangeError(`maxBodySize must be a non-negative number of bytes, got ${maxBodySize}`);
    }
    this.options = {
      port: options?.port ?? 3000,
      host: options?.host ?? '0.0.0.0',
      logLevel: options?.logLevel ?? 'info',
      actorExtractor: options?.actorExtractor ?? defaultActorExtractor,
      maxBodySize,
    };
    this.router = new Router();
    this.logger = new Logger(this.options.logLevel);
    this.startTime = Date.now();

    this.registerBuiltinRoutes();
  }

  /**
   * Registers a route for the given HTTP method and path pattern.
   *
   * @param method - HTTP method (e.g. `'GET'`, `'POST'`).
   * @param path - URL path pattern, supporting `:param` segments.
   * @param capability - SysMARA capability identifier associated with this route.
   * @param handler - Async handler invoked when the route matches.
   * @returns `this` for method chaining.
   */
  route(method: string, path: string, capability: string, handler: Handler): this {
    this.router.add(method, path, capability, handler);
    return this;
  }

  /**
   * Registers a GET route. Shorthand for `route('GET', ...)`.
   *
   * @param path - URL path pattern.
   * @param capability - SysMARA capability identifier.
   * @param handler - Async request handler.
   * @returns `this` for method chaining.
   */
  get(path: string, capability: string, handler: Handler): this {
    return this.route('GET', path, capability, handler);
  }

  /**
   * Registers a POST route. Shorthand for `route('POST', ...)`.
   *
   * @param path - URL path pattern.
   * @param capability - SysMARA capability identifier.
   * @param handler - Async request handler.
   * @returns `this` for method chaining.
   */
  post(path: string, capability: string, handler: Handler): this {
    return this.route('POST', path, capability, handler);
  }

  /**
   * Registers a PUT route. Shorthand for `route('PUT', ...)`.
   *
   * @param path - URL path pattern.
   * @param capability - SysMARA capability identifier.
   * @param handler - Async request handler.
   * @returns `this` for method chaining.
   */
  put(path: string, capability: string, handler: Handler): this {
    return this.route('PUT', path, capability, handler);
  }

  /**
   * Registers a PATCH route. Shorthand for `route('PATCH', ...)`.
   *
   * @param path - URL path pattern.
   * @param capability - SysMARA capability identifier.
   * @param handler - Async request handler.
   * @returns `this` for method chaining.
   */
  patch(path: string, capability: string, handler: Handler): this {
    return this.route('PATCH', path, capability, handler);
  }

  /**
   * Registers a DELETE route. Shorthand for `route('DELETE', ...)`.
   *
   * @param path - URL path pattern.
   * @param capability - SysMARA capability identifier.
   * @param handler - Async request handler.
   * @returns `this` for method chaining.
   */
  delete(path: string, capability: string, handler: Handler): this {
    return this.route('DELETE', path, capability, handler);
  }

  /**
   * Registers an async callback to be invoked during graceful server shutdown.
   * Shutdown handlers run in registration order. Errors in individual handlers
   * are logged but do not prevent subsequent handlers from executing.
   *
   * @param handler - Async cleanup function (e.g. close database connections).
   * @returns `this` for method chaining.
   */
  onShutdown(handler: () => Promise<void>): this {
    this.shutdownHandlers.push(handler);
    return this;
  }

  /**
   * Starts the HTTP server and begins accepting connections.
   * Registers SIGINT and SIGTERM handlers for graceful shutdown; they are
   * removed again by {@link stop}.
   *
   * @returns A promise that resolves once the server is listening.
   */
  async start(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.server = http.createServer((req, res) => {
        // handleRequest answers every error itself; this is the last line of defence
        // so a bug in it can never become an unhandled rejection that kills the process.
        this.handleRequest(req, res).catch((err: unknown) => {
          this.logger.error('Request pipeline failure', errorLogFields(err));
          if (!res.headersSent) {
            sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error', capability: null } });
          } else {
            res.destroy();
          }
        });
      });

      this.server.listen(this.options.port, this.options.host, () => {
        this.logger.info('SysMARA server started', {
          port: this.options.port,
          host: this.options.host,
        });
        resolve();
      });

      this.removeSignalHandlers();
      const shutdown = (): void => {
        void this.stop();
      };
      this.signalHandler = shutdown;
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    });
  }

  /**
   * Gracefully stops the server. Removes the SIGINT/SIGTERM handlers installed
   * by {@link start}, runs all registered shutdown handlers, then closes the
   * underlying HTTP server.
   *
   * @returns A promise that resolves once the server is fully stopped.
   */
  async stop(): Promise<void> {
    this.removeSignalHandlers();
    this.logger.info('Shutting down SysMARA server...');

    for (const handler of this.shutdownHandlers) {
      try {
        await handler();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error('Shutdown handler error', { error: message });
      }
    }

    const server = this.server;
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
      this.server = null;
    }

    this.logger.info('SysMARA server stopped');
  }

  /**
   * Returns the address the server is listening on.
   * Useful for tests that bind to port 0 and need the actual port.
   *
   * @returns The address object or null if not listening.
   */
  getAddress(): { address: string; port: number } | null {
    if (!this.server) return null;
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') return null;
    return { address: addr.address, port: addr.port };
  }

  /**
   * Returns route specifications for all registered routes, suitable for
   * introspection or API documentation generation.
   *
   * @returns An array of {@link RouteSpec} objects (method, path, capability).
   */
  getRouteSpecs(): RouteSpec[] {
    return this.router.getRoutes().map((route) => ({
      method: route.method as RouteSpec['method'],
      path: route.path,
      capability: route.capability,
    }));
  }

  /** Detaches the process signal listeners installed by {@link start}, if any. */
  private removeSignalHandlers(): void {
    if (this.signalHandler) {
      process.off('SIGINT', this.signalHandler);
      process.off('SIGTERM', this.signalHandler);
      this.signalHandler = null;
    }
  }

  private registerBuiltinRoutes(): void {
    this.router.add('GET', '/health', 'system:health', async () => {
      return {
        status: 'ok',
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
      };
    });

    this.router.add('GET', '/_sysmara/routes', 'system:routes', async () => {
      return this.router.getRoutes().map((r) => ({
        method: r.method,
        path: r.path,
        capability: r.capability,
      }));
    });
  }

  /**
   * The request pipeline: URL parsing, routing, body parsing, actor
   * extraction and the handler, all inside one try block, so any error —
   * including a malformed URL — becomes a JSON error response.
   */
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const rawUrl = req.url ?? '/';
    const questionIndex = rawUrl.indexOf('?');
    const pathname = questionIndex === -1 ? rawUrl : rawUrl.slice(0, questionIndex);
    let capability: string | null = null;

    try {
      const query = parseQueryString(questionIndex === -1 ? '' : rawUrl.slice(questionIndex + 1));
      this.logger.debug('Incoming request', { method, path: pathname });

      const result = this.router.match(method, pathname);
      if (!result) {
        this.sendRouteMiss(res, method, pathname);
        return;
      }

      const { route, params } = result;
      capability = route.capability;

      // Parse body for methods that have one
      let body: unknown = null;
      if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
        const rawBody = await readBody(req, this.options.maxBodySize);
        if (rawBody.length > 0) {
          try {
            body = JSON.parse(rawBody);
          } catch {
            sendJson(res, 400, {
              error: {
                code: 'BAD_REQUEST',
                message: 'Invalid JSON body',
                capability,
              },
            });
            return;
          }
        }
      }

      // Extract actor
      const actor = await this.options.actorExtractor(req);

      const ctx: HandlerContext = {
        params,
        query,
        body,
        actor,
        capability: route.capability,
        request: { method, path: pathname },
      };

      const responseData = await route.handler(ctx);
      sendJson(res, 200, responseData);
    } catch (err) {
      this.sendError(req, res, err, { method, path: pathname, capability });
    }
  }

  /** Answers a request no route matched: 405 when another method matches the path, else 404. */
  private sendRouteMiss(res: ServerResponse, method: string, pathname: string): void {
    // Each probe only scans that method's routes; the request method already missed.
    const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter(
      (m) => m !== method && this.router.match(m, pathname) !== null,
    );
    if (allowedMethods.length > 0) {
      sendJson(res, 405, {
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: `Method ${method} not allowed. Allowed: ${allowedMethods.join(', ')}`,
          capability: null,
        },
      });
    } else {
      sendJson(res, 404, {
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found',
          capability: null,
        },
      });
    }
  }

  /** Turns an error thrown anywhere in the pipeline into a JSON error response. */
  private sendError(
    req: IncomingMessage,
    res: ServerResponse,
    err: unknown,
    request: { method: string; path: string; capability: string | null },
  ): void {
    if (err instanceof PayloadTooLargeError) {
      // Stop accepting the oversized upload: close the connection once the 413 is sent.
      res.setHeader('Connection', 'close');
      res.once('finish', () => {
        req.destroy();
      });
    }
    if (res.headersSent) {
      // The response already started (e.g. serialization failed mid-way): just drop the connection.
      res.destroy();
      return;
    }
    // Database constraint violations (NOT NULL/CHECK → 400, UNIQUE/FK → 409) are client errors.
    const known = err instanceof SysmaraError ? err : constraintViolationError(err);
    if (known) {
      sendJson(res, known.statusCode, {
        error: {
          code: known.code,
          message: known.message,
          capability: request.capability,
          ...(known.details ? { details: known.details } : {}),
        },
      });
      return;
    }
    this.logger.error('Unhandled error', errorLogFields(err, request));
    sendJson(res, 500, {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        capability: request.capability,
      },
    });
  }
}

/**
 * Log fields for an unexpected error: its message plus, for `Error`s, the
 * stack and the message of its `cause`, so a 500 can be traced from the log.
 *
 * @param err - The thrown value.
 * @param context - Request fields logged between the message and the stack.
 * @returns `{ error, ...context, stack?, cause? }`.
 */
function errorLogFields(err: unknown, context: Record<string, unknown> = {}): Record<string, unknown> {
  if (!(err instanceof Error)) return { error: String(err), ...context };
  const fields: Record<string, unknown> = { error: err.message, ...context };
  if (err.stack !== undefined) fields.stack = err.stack;
  if (err.cause !== undefined) fields.cause = err.cause instanceof Error ? err.cause.message : String(err.cause);
  return fields;
}
