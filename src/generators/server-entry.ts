/**
 * @module generators/server-entry
 * Generates the editable, bootstrap-only server.ts entry point; capability
 * routes are registered from the generated zone (see compiler/wiring-compiler).
 */

import type { SystemSpecs } from '../types/index.js';
import type { DatabaseProvider } from '../database/adapter.js';
import type { AdapterName } from '../database/adapter.js';
import { tsStringLiteral } from '../shared/naming.js';
import { readPackageVersion } from '../shared/package-version.js';
import { stampScaffold } from '../shared/scaffold-stamp.js';

/** A generated text file with a relative path and string content. */
interface GeneratedTextFile {
  path: string;
  content: string;
}

/**
 * Generates the editable `app/server.ts`: bootstrap only — config, ORM,
 * actor extractor, listen and shutdown. Routes are not listed here: they are
 * registered by `registerCapabilities` from the generated zone
 * (`app/generated/handlers-index.ts` and `app/generated/wiring/`), which
 * every `sysmara build` rewrites — so capabilities added to the specs are
 * served without regenerating or editing this file.
 *
 * @param _specs - The system specs (unused: the entry point holds no spec data).
 * @param options - Database, ORM, connection string and port fallbacks, and
 *   the `@sysmara/core` version for the scaffold stamp (defaults to the installed one).
 */
export function generateServerEntry(
  _specs: SystemSpecs,
  options: {
    db?: DatabaseProvider;
    orm?: AdapterName;
    connectionString?: string;
    port?: number;
    version?: string;
  } = {},
): GeneratedTextFile {
  const db = options.db ?? 'sqlite';
  const orm = options.orm ?? 'sysmara-orm';
  const port = options.port ?? 3000;
  const connStr = options.connectionString ?? (db === 'sqlite' ? 'sqlite://./data.db' : '');

  const content = `// ============================================================
// GENERATED SERVER ENTRY POINT
// Edit Zone: editable — generated once, safe to modify
// Bootstrap only: capability routes come from ./generated/handlers-index.ts,
// which every \`sysmara build\` rewrites from the specs.
// ============================================================

import { SysmaraServer, SysmaraORM, resolveConfig, parseSpecDirectory, headerActorExtractor, resolveSqliteConnection } from '@sysmara/core';
import type { DatabaseAdapterConfig } from '@sysmara/core';
import * as path from 'node:path';
import { registerCapabilities } from './generated/handlers-index.js';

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

  // Create server; the runtime's headerActorExtractor reads X-Actor-Id / X-Actor-Roles.
  // It trusts the client — swap in your own actorExtractor for production auth.
  const port = config.port ?? ${port};
  const host = config.host ?? '0.0.0.0';
  const server = new SysmaraServer({ port, host, actorExtractor: headerActorExtractor });

  // Register every capability route with its handler (and inject the ORM into each handler)
  registerCapabilities(server, orm);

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

  return { path: 'server.ts', content: stampScaffold(content, options.version ?? readPackageVersion()) };
}
