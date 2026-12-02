/**
 * @module generators/server-entry
 * Generates a runnable server.ts entry point that auto-wires
 * all capability handlers to HTTP routes.
 */

import type { SystemSpecs } from '../types/index.js';
import { resolveCapability } from '../model/capability-semantics.js';
import type { DatabaseProvider } from '../database/adapter.js';
import type { AdapterName } from '../database/adapter.js';

/** A generated text file with a relative path and string content. */
interface GeneratedTextFile {
  path: string;
  content: string;
}

function toPascalCase(name: string): string {
  return name
    .split(/[_-]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
}

/**
 * Generates a server.ts entry point that imports all scaffolded capability
 * handlers and registers them as routes on SysmaraServer.
 */
export function generateServerEntry(
  specs: SystemSpecs,
  options: {
    db?: DatabaseProvider;
    orm?: AdapterName;
    connectionString?: string;
    port?: number;
  } = {},
): GeneratedTextFile {
  const db = options.db ?? 'sqlite';
  const orm = options.orm ?? 'sysmara-orm';
  const port = options.port ?? 3000;
  const connStr = options.connectionString ?? (db === 'sqlite' ? 'sqlite://./data.db' : '');

  // Generate imports for each capability handler
  const capImports = specs.capabilities
    .map((cap) => {
      const pascal = toPascalCase(cap.name);
      return `import { handle${pascal}, setOrm as setOrm${pascal} } from './capabilities/${cap.name}.js';`;
    })
    .join('\n');

  // Generate ORM setter calls
  const ormSetters = specs.capabilities
    .map((cap) => {
      const pascal = toPascalCase(cap.name);
      return `  setOrm${pascal}(orm);`;
    })
    .join('\n');

  // Generate route registrations
  const routeRegistrations = specs.capabilities
    .map((cap) => {
      const { method, path } = resolveCapability(cap, specs).route;
      const pascal = toPascalCase(cap.name);
      const methodLower = method.toLowerCase();
      return `  server.${methodLower}('${path}', '${cap.name}', handle${pascal});`;
    })
    .join('\n');

  const content = `// ============================================================
// GENERATED SERVER ENTRY POINT
// Edit Zone: editable — generated once, safe to modify
// Re-generate with: sysmara build
// ============================================================

import { SysmaraServer, SysmaraORM, resolveConfig, parseSpecDirectory } from '@sysmara/core';
import type { DatabaseAdapterConfig, ActorContext } from '@sysmara/core';
import type { IncomingMessage } from 'node:http';
import * as path from 'node:path';

// Import capability handlers
${capImports}

/**
 * Extract actor identity from HTTP headers.
 * Send X-Actor-Id and X-Actor-Roles headers to authenticate.
 * Without these headers, requests are treated as anonymous.
 */
function headerActorExtractor(req: IncomingMessage): Promise<ActorContext> {
  const id = (req.headers['x-actor-id'] as string) ?? 'anonymous';
  const rolesHeader = (req.headers['x-actor-roles'] as string) ?? '';
  const roles = rolesHeader ? rolesHeader.split(',').map(r => r.trim()) : [];
  return Promise.resolve({ id, roles, attributes: {} });
}

async function main(): Promise<void> {
  // Load config
  const config = resolveConfig();

  // Parse specs to pass to ORM for schema generation
  const specDir = path.resolve(process.cwd(), config.specDir ?? 'system');
  const parsed = await parseSpecDirectory(specDir);
  if (!parsed.specs) {
    console.error('Failed to parse specs. Run "sysmara validate" for details.');
    process.exit(1);
  }
  const specs = parsed.specs;

  // Database configuration
  const dbConfig: DatabaseAdapterConfig = config.database ?? {
    adapter: '${orm}',
    provider: '${db}',
    connectionString: '${connStr}',
  };

  // Initialize ORM with real specs
  const orm = new SysmaraORM(dbConfig, specs);
  await orm.connect();
  await orm.applySchema();

  // Inject ORM into capability handlers
${ormSetters}

  // Create server with header-based actor extraction
  const port = config.port ?? ${port};
  const host = config.host ?? '0.0.0.0';
  const server = new SysmaraServer({ port, host, actorExtractor: headerActorExtractor });

  // Register routes
${routeRegistrations}

  // Graceful shutdown
  server.onShutdown(async () => {
    await orm.disconnect();
  });

  // Start
  await server.start();
  console.log(\`SysMARA server running at http://\${host === '0.0.0.0' ? 'localhost' : host}:\${port}\`);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
`;

  return { path: 'server.ts', content };
}
