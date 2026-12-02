/**
 * @module cli/commands/start
 * CLI command that starts the SysMARA application server.
 * Parses specs, connects to the database, auto-wires capability handlers
 * to HTTP routes, applies schema, and starts the server.
 */

import * as path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { SysmaraConfig, HandlerContext, CapabilitySpec, SystemSpecs, EntitySpec, ActorContext } from '../../types/index.js';
import { parseSpecDirectory } from '../../spec/index.js';
import { SysmaraServer } from '../../runtime/server.js';
import { BadRequestError, NotFoundError, ValidationError } from '../../runtime/errors.js';
import { SysmaraORM } from '../../database/adapters/sysmara-orm/orm.js';
import { resolveCapability } from '../../model/capability-semantics.js';
import type { DatabaseAdapterConfig } from '../../database/adapter.js';
import { header, success, error, info } from '../format.js';
import { parsePortFlag } from '../args.js';

/**
 * Extract actor identity from HTTP headers.
 * Reads X-Actor-Id and X-Actor-Roles from the request.
 */
function headerActorExtractor(req: IncomingMessage): Promise<ActorContext> {
  const id = (req.headers['x-actor-id'] as string) ?? 'anonymous';
  const rolesHeader = (req.headers['x-actor-roles'] as string) ?? '';
  const roles = rolesHeader ? rolesHeader.split(',').map(r => r.trim()) : [];
  return Promise.resolve({ id, roles, attributes: {} });
}

/**
 * Returns a sensible default value for an entity field.
 * Used to populate required entity fields that the capability input doesn't provide.
 * Inspects field name, type, description, and constraints for hints.
 */
function defaultForField(field: { name: string; type: string; description?: string; constraints?: Array<{ type: string; value: unknown }> }): unknown {
  // Check for enum constraint — use first enum value
  if (field.constraints) {
    const enumConstraint = field.constraints.find(c => c.type === 'enum');
    if (enumConstraint && Array.isArray(enumConstraint.value) && enumConstraint.value.length > 0) {
      return enumConstraint.value[0];
    }
  }

  // Check description for pipe-separated values (e.g., "pending | in_progress | done")
  if (field.description) {
    const pipeMatch = field.description.match(/^(\w+)\s*\|/);
    if (pipeMatch) {
      return pipeMatch[1];
    }
  }

  // Common field name heuristics
  const name = field.name.toLowerCase();
  if (name === 'status') return 'pending';
  if (name === 'role') return 'user';
  if (name === 'type' || name === 'kind') return 'default';

  switch (field.type.toLowerCase()) {
    case 'string':
    case 'text':
    case 'enum':
      return '';
    case 'number':
    case 'integer':
    case 'float':
    case 'decimal':
    case 'bigint':
      return 0;
    case 'boolean':
    case 'bool':
      return false;
    default:
      return '';
  }
}

/**
 * Parses a pagination query parameter (`limit` / `offset`).
 * Absent or empty values yield the fallback; anything that is not a
 * non-negative integer is rejected instead of being passed on as `NaN`.
 *
 * @param raw - The raw query string value.
 * @param name - Parameter name, used in the error message.
 * @param fallback - Value to use when the parameter is absent.
 * @returns The parsed non-negative integer.
 * @throws ValidationError (HTTP 400) if the value is malformed or negative.
 */
export function parsePaginationParam(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new ValidationError(`Invalid ${name}: must be a non-negative integer`, { field: name });
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new ValidationError(`Invalid ${name}: must be a non-negative integer`, { field: name });
  }
  return value;
}

/**
 * Creates a generic handler for a capability that routes through the ORM.
 */
export function createCapabilityHandler(
  cap: CapabilitySpec,
  orm: SysmaraORM,
  specs: SystemSpecs,
): (ctx: HandlerContext) => Promise<unknown> {
  const resolved = resolveCapability(cap, specs);
  // Custom capabilities have no generic behaviour; fall back to reading by id.
  const op = resolved.operation === 'custom' ? 'read' : resolved.operation;
  const primaryEntity = cap.entities[0] ?? 'unknown';
  const entity = specs.entities.find((e: EntitySpec) => e.name === primaryEntity);

  return async (ctx: HandlerContext): Promise<unknown> => {
    const repo = orm.repository<Record<string, unknown>>(primaryEntity, cap.name);

    switch (op) {
      case 'create': {
        const input = (ctx.body ?? {}) as Record<string, unknown>;
        // Validate required input fields
        for (const field of cap.input) {
          if (field.required && !(field.name in input)) {
            throw new ValidationError(`Missing required field: ${field.name}`, { field: field.name });
          }
        }
        // Auto-fill required entity fields not in input (e.g., status defaults)
        if (entity) {
          const inputFieldNames = new Set(cap.input.map(f => f.name));
          for (const field of entity.fields) {
            if (field.required && !(field.name in input) && !inputFieldNames.has(field.name)
                && field.name !== 'id' && field.name !== 'created_at' && field.name !== 'updated_at') {
              input[field.name] = defaultForField(field);
            }
          }
        }
        const result = await repo.create(input);
        return result;
      }
      case 'read': {
        const id = ctx.params.id;
        if (!id) {
          throw new BadRequestError('Missing id parameter');
        }
        const result = await repo.findById(id);
        if (!result) {
          throw new NotFoundError(`${primaryEntity} not found`);
        }
        return result;
      }
      case 'list': {
        const { limit: limitStr, offset: offsetStr, order_by, order_dir, ...filterParams } = ctx.query as Record<string, string>;
        const limit = parsePaginationParam(limitStr, 'limit', 50);
        const offset = parsePaginationParam(offsetStr, 'offset', 0);
        const results = await repo.findMany(
          Object.keys(filterParams).length > 0 ? filterParams : undefined,
          { limit, offset, orderBy: order_by, orderDir: order_dir as 'ASC' | 'DESC' | undefined },
        );
        return { items: results, count: results.length, limit, offset };
      }
      case 'update': {
        const id = ctx.params.id;
        if (!id) {
          throw new BadRequestError('Missing id parameter');
        }
        const data = (ctx.body ?? {}) as Record<string, unknown>;
        const result = await repo.update(id, data);
        return result;
      }
      case 'delete': {
        const id = ctx.params.id;
        if (!id) {
          throw new BadRequestError('Missing id parameter');
        }
        await repo.delete(id);
        return { success: true, deleted: id };
      }
      case 'transition': {
        const id = ctx.params.id ?? ((ctx.body as Record<string, unknown>)?.id as string);
        if (!id) {
          throw new BadRequestError('Missing id parameter');
        }
        const existing = await repo.findById(id);
        if (!existing) {
          throw new NotFoundError(`${primaryEntity} not found`);
        }
        const transition = resolved.transition ?? { field: 'status', to: 'updated' };
        const extraData = (ctx.body ?? {}) as Record<string, unknown>;
        delete extraData.id;
        const result = await repo.update(id, { ...extraData, [transition.field]: transition.to });
        return result;
      }
      case 'associate': {
        const assocEntity = (cap.entities.length > 1 ? cap.entities[1] : primaryEntity) as string;
        const assocRepo = orm.repository<Record<string, unknown>>(assocEntity, cap.name);
        const input = (ctx.body ?? {}) as Record<string, unknown>;
        const result = await assocRepo.create(input);
        return result;
      }
      case 'dissociate': {
        const assocEntity = (cap.entities.length > 1 ? cap.entities[1] : primaryEntity) as string;
        const assocRepo = orm.repository<Record<string, unknown>>(assocEntity, cap.name);
        const id = ctx.params.id ?? ((ctx.body as Record<string, unknown>)?.id as string);
        if (!id) {
          throw new BadRequestError('Missing id parameter');
        }
        await assocRepo.delete(id);
        return { success: true, deleted: id };
      }
    }
  };
}

/**
 * Starts the SysMARA server with auto-wired routes from specs.
 *
 * @param cwd - Current working directory (project root).
 * @param config - Resolved SysMARA project configuration.
 * @param flags - Additional flags (--no-schema, --port, etc.)
 */
export async function commandStart(
  cwd: string,
  config: SysmaraConfig,
  flags: Record<string, string> = {},
): Promise<void> {
  const specDir = path.resolve(cwd, config.specDir);
  console.log(header('SysMARA Server'));

  // 1. Parse specs
  console.log('\n  Parsing specs...');
  const result = await parseSpecDirectory(specDir);

  if (!result.specs) {
    console.error(error('Failed to parse specs. Run "sysmara validate" for details.'));
    process.exit(1);
  }

  const specs = result.specs;
  console.log(info(
    `Found ${specs.entities.length} entities, ${specs.capabilities.length} capabilities`
  ));

  // 2. Connect to database
  console.log('\n  Connecting to database...');
  const dbConfig: DatabaseAdapterConfig = {
    adapter: config.database?.adapter ?? 'sysmara-orm',
    provider: config.database?.provider ?? 'sqlite',
    connectionString: config.database?.connectionString ?? 'sqlite://./data.db',
  };

  const orm = new SysmaraORM(dbConfig, specs);
  await orm.connect();
  console.log(info(`Connected to ${dbConfig.provider} (${dbConfig.adapter})`));

  // 3. Apply schema (create tables)
  const skipSchema = flags['no-schema'] !== undefined;
  if (!skipSchema) {
    console.log('  Applying database schema...');
    await orm.applySchema();
    console.log(info('Schema applied (tables created if not existing)'));
  }

  // 4. Create server
  const port = parsePortFlag(flags.port, config.port);
  const host = flags.host ?? config.host;
  const server = new SysmaraServer({ port, host, actorExtractor: headerActorExtractor });

  // 5. Auto-wire capability routes
  console.log('\n  Registering routes...');
  const registeredRoutes: Array<{ method: string; path: string; capability: string }> = [];

  for (const cap of specs.capabilities) {
    const { method, path: routePath } = resolveCapability(cap, specs).route;
    const handler = createCapabilityHandler(cap, orm, specs);
    server.route(method, routePath, cap.name, handler);
    registeredRoutes.push({ method, path: routePath, capability: cap.name });
    console.log(info(`${method.padEnd(6)} ${routePath.padEnd(25)} → ${cap.name}`));
  }

  // 6. Register shutdown handler
  server.onShutdown(async () => {
    console.log('  Closing database connection...');
    await orm.disconnect();
  });

  // 7. Start server
  console.log('');
  await server.start();
  console.log(success(`Server running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
  console.log(info(`${registeredRoutes.length} capability routes + health/routes endpoints`));
  console.log('');
  console.log('  Routes:');
  console.log(`    GET  /health                → system:health`);
  console.log(`    GET  /_sysmara/routes       → system:routes`);
  for (const r of registeredRoutes) {
    console.log(`    ${r.method.padEnd(6)} ${r.path.padEnd(25)} → ${r.capability}`);
  }
  console.log('');
  console.log('  Press Ctrl+C to stop.');
}
