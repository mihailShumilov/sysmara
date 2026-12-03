/**
 * @module cli/commands/start
 * CLI command that starts the SysMARA application server.
 * Thin shell: parses specs, refuses to serve specs whose diagnostics report
 * errors, connects to the database, applies the schema, registers the
 * auto-wired handlers from runtime/auto-handlers.ts (which enforce capability
 * policies) and starts the server.
 */

import type { SysmaraConfig } from '../../types/index.js';
import { SysmaraServer } from '../../runtime/server.js';
import { headerActorExtractor, registerCapabilityRoutes } from '../../runtime/auto-handlers.js';
import { SysmaraORM } from '../../database/adapters/sysmara-orm/orm.js';
import { resolveSqliteConnection } from '../../database/adapters/sysmara-orm/driver.js';
import type { DatabaseAdapterConfig } from '../../database/adapter.js';
import { runDiagnostics } from '../../diagnostics/engine.js';
import { header, success, info, error, warning } from '../format.js';
import { parseSpecsOrExit, printDiagnosticLines } from '../shared.js';
import { parsePortFlag } from '../args.js';

/** Printed at startup: `sysmara start` identifies actors with {@link headerActorExtractor}. */
export const HEADER_ACTOR_WARNING =
  'Actor identity is read from client-supplied X-Actor-Id / X-Actor-Roles headers; use sysmara start only in development or behind an authenticating proxy';

/**
 * Starts the SysMARA server with auto-wired routes from specs.
 *
 * @param cwd - Current working directory (project root).
 * @param config - Resolved SysMARA project configuration.
 * @param flags - Additional flags (--no-schema, --port, etc.)
 * @returns The running server (used by tests; the CLI ignores it).
 */
export async function commandStart(
  cwd: string,
  config: SysmaraConfig,
  flags: Record<string, string> = {},
): Promise<SysmaraServer> {
  console.log(header('SysMARA Server'));

  // 1. Parse specs
  console.log('\n  Parsing specs...');
  const specs = await parseSpecsOrExit(cwd, config);
  console.log(info(
    `Found ${specs.entities.length} entities, ${specs.capabilities.length} capabilities`
  ));

  // 1b. Refuse to serve specs with diagnostic errors (e.g. AX701: only one of two
  // colliding routes would be reachable). Warnings are printed but do not block.
  const report = runDiagnostics(specs);
  const errors = report.diagnostics.filter((d) => d.severity === 'error');
  const warnings = report.diagnostics.filter((d) => d.severity === 'warning');
  if (errors.length > 0) {
    console.error(error(`Refusing to start: ${errors.length} diagnostic error(s). Fix them, then run "sysmara start" again:`));
    printDiagnosticLines(errors.map((d) => ({ severity: d.severity, message: `${d.code} ${d.message}` })), '    ');
    process.exit(1);
  }
  if (warnings.length > 0) {
    console.log(warning(`${warnings.length} diagnostic warning(s):`));
    printDiagnosticLines(warnings.map((d) => ({ severity: d.severity, message: `${d.code} ${d.message}` })), '    ');
  }

  // 2. Connect to database
  console.log('\n  Connecting to database...');
  const provider = config.database?.provider ?? 'sqlite';
  const rawConnection = config.database?.connectionString ?? 'sqlite://./data.db';
  const dbConfig: DatabaseAdapterConfig = {
    adapter: config.database?.adapter ?? 'sysmara-orm',
    provider,
    // A relative SQLite file is relative to the project root, not the process cwd.
    connectionString: provider === 'sqlite' ? resolveSqliteConnection(rawConnection, cwd) : rawConnection,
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
  // ADR-011: the default extractor trusts whatever the client sends
  console.log(warning(HEADER_ACTOR_WARNING));

  // 5. Auto-wire capability routes (handlers enforce capability policies)
  console.log('\n  Registering routes...');
  const registeredRoutes = registerCapabilityRoutes(server, specs, orm);
  for (const r of registeredRoutes) {
    console.log(info(`${r.method.padEnd(6)} ${r.path.padEnd(25)} → ${r.capability}`));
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
  return server;
}
