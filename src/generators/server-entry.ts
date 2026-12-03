/**
 * @module generators/server-entry
 * Generates a runnable server.ts entry point that auto-wires
 * all capability handlers to HTTP routes.
 */

import type { SystemSpecs } from '../types/index.js';
import { resolveCapability } from '../model/capability-semantics.js';
import type { DatabaseProvider } from '../database/adapter.js';
import type { AdapterName } from '../database/adapter.js';
import { toPascalCase, tsStringLiteral } from '../shared/naming.js';

/** A generated text file with a relative path and string content. */
interface GeneratedTextFile {
  path: string;
  content: string;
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
      return `import { handle${pascal}, setOrm as setOrm${pascal} } from ${tsStringLiteral(`./capabilities/${cap.name}.js`)};`;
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
      return `  server.${methodLower}(${tsStringLiteral(path)}, ${tsStringLiteral(cap.name)}, handle${pascal});`;
    })
    .join('\n');

  const content = `// ============================================================
// GENERATED SERVER ENTRY POINT
// Edit Zone: editable — generated once, safe to modify
// Re-generate with: sysmara build
// ============================================================

import { SysmaraServer, SysmaraORM, resolveConfig, parseSpecDirectory, headerActorExtractor, resolveSqliteConnection } from '@sysmara/core';
import type { DatabaseAdapterConfig } from '@sysmara/core';
import * as path from 'node:path';

// Import capability handlers
${capImports}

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

  // Database configuration. A relative SQLite file is relative to the project
  // root, exactly as in sysmara start (not to wherever the process was started).
  const provider = config.database?.provider ?? ${tsStringLiteral(db)};
  const rawConnection = config.database?.connectionString ?? ${tsStringLiteral(connStr)};
  const dbConfig: DatabaseAdapterConfig = {
    adapter: config.database?.adapter ?? ${tsStringLiteral(orm)},
    provider,
    connectionString: provider === 'sqlite' ? resolveSqliteConnection(rawConnection, process.cwd()) : rawConnection,
  };

  // Initialize ORM with real specs
  const orm = new SysmaraORM(dbConfig, specs);
  await orm.connect();
  await orm.applySchema();

  // Inject ORM into capability handlers
${ormSetters}

  // Create server; the runtime's headerActorExtractor reads X-Actor-Id / X-Actor-Roles.
  // It trusts the client — swap in your own actorExtractor for production auth.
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
