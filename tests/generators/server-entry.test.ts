import { describe, it, expect } from 'vitest';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
import { compileWiring } from '../../src/compiler/wiring-compiler.js';
import { readPackageVersion } from '../../src/shared/package-version.js';
import { readScaffoldStamp } from '../../src/shared/scaffold-stamp.js';
import type { CapabilitySpec, SystemSpecs } from '../../src/types/index.js';

function makeCapability(name: string, overrides: Partial<CapabilitySpec> = {}): CapabilitySpec {
  return {
    name,
    description: `Capability ${name}`,
    module: 'tasks',
    entities: ['todo'],
    input: [],
    output: [],
    policies: [],
    invariants: [],
    ...overrides,
  };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [
      {
        name: 'todo',
        description: 'A todo',
        module: 'tasks',
        fields: [
          { name: 'id', type: 'string', required: true },
          { name: 'title', type: 'string', required: true },
        ],
      },
    ],
    capabilities: [
      makeCapability('create_todo'),
      makeCapability('get_todo'),
      makeCapability('list_todos'),
      makeCapability('complete_todo'),
      makeCapability('delete_todo'),
    ],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

/** Collects `{ symbol -> module }` read by the generated handler registry (`h_x.handleFoo`, `h_x.setOrm`). */
function registryReads(source: string): Array<{ symbol: string; file: string }> {
  const modules = new Map<string, string>();
  for (const m of source.matchAll(/^import \* as (\w+) from '\.\.\/(capabilities\/[\w-]+)\.js';$/gm)) {
    modules.set(m[1] ?? '', `${m[2] ?? ''}.ts`);
  }
  const result: Array<{ symbol: string; file: string }> = [];
  for (const m of source.matchAll(/\b(h_\w+)\.(\w+)\b/g)) {
    result.push({ symbol: m[2] ?? '', file: modules.get(m[1] ?? '') ?? `unknown module ${m[1] ?? ''}` });
  }
  return result;
}

function exportsSymbol(source: string, symbol: string): boolean {
  return new RegExp(`export (?:async )?(?:function|const|let|class) ${symbol}\\b`).test(source);
}

function handlersIndex(specs: SystemSpecs): string {
  return compileWiring(specs).find((f) => f.path === 'handlers-index.ts')?.content ?? '';
}

describe('generateServerEntry', () => {
  it('holds no spec data: the same server.ts for any specs', () => {
    const a = generateServerEntry(makeSpecs()).content;
    const b = generateServerEntry(makeSpecs({ capabilities: [makeCapability('archive_todo')] })).content;
    expect(a).toBe(b);
    expect(a).not.toContain('./capabilities/');
  });

  it('registers routes through the generated handler registry', () => {
    const content = generateServerEntry(makeSpecs()).content;
    expect(content).toContain("import { registerCapabilities } from './generated/handlers-index.js';");
    expect(content).toContain('  registerCapabilities(server, orm);');
  });

  it('carries the Scaffolded-By stamp of the given (or installed) version', () => {
    expect(generateServerEntry(makeSpecs(), { version: '1.2.3' }).content).toContain('// Scaffolded-By: @sysmara/core@1.2.3\n');
    expect(readScaffoldStamp(generateServerEntry(makeSpecs()).content)).toBe(readPackageVersion());
  });

  it.each([
    ['implement', true],
    ['--no-implement', false],
  ])('every symbol the handler registry reads is exported by the %s scaffold', (_label, implement) => {
    const specs = makeSpecs();
    const files = new Map(scaffoldSpecs(specs, { implement }).files.map((f) => [f.path, f.content]));

    const reads = registryReads(handlersIndex(specs));
    expect(reads).toHaveLength(10);
    for (const { symbol, file } of reads) {
      const content = files.get(file);
      expect(content, `missing scaffold file ${file}`).toBeDefined();
      expect(exportsSymbol(content ?? '', symbol), `${file} does not export ${symbol}`).toBe(true);
    }
  });
});

describe('generateServerEntry output', () => {
  it('pins the full server.ts for the default sqlite / sysmara-orm setup', () => {
    const specs = makeSpecs({ capabilities: [makeCapability('create_todo'), makeCapability('publish_todo')] });
    expect(generateServerEntry(specs, { version: '0.0.0-test' }).content).toMatchInlineSnapshot(`
      "// ============================================================
      // GENERATED SERVER ENTRY POINT
      // Edit Zone: editable — generated once, safe to modify
      // Scaffolded-By: @sysmara/core@0.0.0-test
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
        const provider = config.database?.provider ?? 'sqlite';
        const rawConnection = config.database?.connectionString ?? 'sqlite://./data.db';
        const dbConfig: DatabaseAdapterConfig = {
          adapter: config.database?.adapter ?? 'sysmara-orm',
          provider,
          connectionString: provider === 'sqlite' ? resolveSqliteConnection(rawConnection, process.cwd()) : rawConnection,
        };

        // Initialize ORM with real specs
        const orm = new SysmaraORM(dbConfig, specs);
        await orm.connect();
        await orm.applySchema();

        // Create server; the runtime's headerActorExtractor reads X-Actor-Id / X-Actor-Roles.
        // It trusts the client — swap in your own actorExtractor for production auth.
        const port = config.port ?? 3000;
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
      "
    `);
  });

  it('uses the runtime headerActorExtractor instead of a local copy', () => {
    const content = generateServerEntry(makeSpecs()).content;
    expect(content).toMatch(/^import \{[^}]*\bheaderActorExtractor\b[^}]*\} from '@sysmara\/core';$/m);
    expect(content).not.toContain('function headerActorExtractor');
    expect(content).not.toContain("from 'node:http'");
    expect(content).toContain('actorExtractor: headerActorExtractor');
  });

  it('resolves a relative SQLite file against the project root, as sysmara start does', () => {
    const content = generateServerEntry(makeSpecs()).content;
    expect(content).toMatch(/^import \{[^}]*\bresolveSqliteConnection\b[^}]*\} from '@sysmara\/core';$/m);
    expect(content).toContain("connectionString: provider === 'sqlite' ? resolveSqliteConnection(rawConnection, process.cwd()) : rawConnection,");
  });

  it('returns server.ts as the file path', () => {
    expect(generateServerEntry(makeSpecs()).path).toBe('server.ts');
  });

  it('bakes provider, adapter, connection string and port into the fallback config', () => {
    const content = generateServerEntry(makeSpecs(), {
      db: 'postgresql',
      orm: 'sysmara-orm',
      connectionString: 'postgres://localhost/app',
      port: 8080,
    }).content;
    expect(content).toContain("const provider = config.database?.provider ?? 'postgresql';");
    expect(content).toContain("const rawConnection = config.database?.connectionString ?? 'postgres://localhost/app';");
    expect(content).toContain("adapter: config.database?.adapter ?? 'sysmara-orm',");
    expect(content).toContain('  const port = config.port ?? 8080;');
  });

  it('defaults the connection string to empty for non-sqlite providers', () => {
    const content = generateServerEntry(makeSpecs(), { db: 'mysql' }).content;
    expect(content).toContain("const provider = config.database?.provider ?? 'mysql';");
    expect(content).toContain("const rawConnection = config.database?.connectionString ?? '';");
  });
});
