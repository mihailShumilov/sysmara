import { describe, it, expect } from 'vitest';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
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

/** Collects `{ symbol -> module }` from named imports of local capability files. */
function capabilityImports(source: string): Array<{ symbol: string; file: string }> {
  const result: Array<{ symbol: string; file: string }> = [];
  const re = /import \{([^}]+)\} from '\.\/(capabilities\/[\w-]+)\.js';/g;
  for (const match of source.matchAll(re)) {
    const names = match[1] ?? '';
    const file = `${match[2] ?? ''}.ts`;
    for (const part of names.split(',')) {
      const symbol = part.trim().split(/\s+as\s+/)[0]?.trim();
      if (symbol) result.push({ symbol, file });
    }
  }
  return result;
}

function exportsSymbol(source: string, symbol: string): boolean {
  return new RegExp(`export (?:async )?(?:function|const|let|class) ${symbol}\\b`).test(source);
}

describe('generateServerEntry', () => {
  it('imports a handler and setOrm from every capability', () => {
    const entry = generateServerEntry(makeSpecs());
    const imports = capabilityImports(entry.content);
    expect(imports).toHaveLength(10);
    expect(imports.map((i) => i.symbol)).toContain('setOrm');
    expect(imports.map((i) => i.symbol)).toContain('handleCreateTodo');
  });

  it.each([
    ['implement', true],
    ['--no-implement', false],
  ])('every symbol imported by server.ts is exported by the %s scaffold', (_label, implement) => {
    const specs = makeSpecs();
    const entry = generateServerEntry(specs);
    const files = new Map(scaffoldSpecs(specs, { implement }).files.map((f) => [f.path, f.content]));

    const imports = capabilityImports(entry.content);
    expect(imports.length).toBeGreaterThan(0);
    for (const { symbol, file } of imports) {
      const content = files.get(file);
      expect(content, `missing scaffold file ${file}`).toBeDefined();
      expect(exportsSymbol(content ?? '', symbol), `${file} does not export ${symbol}`).toBe(true);
    }
  });
});

describe('generateServerEntry output', () => {
  it('pins the full server.ts for the default sqlite / sysmara-orm setup', () => {
    const specs = makeSpecs({ capabilities: [makeCapability('create_todo'), makeCapability('publish_todo')] });
    expect(generateServerEntry(specs).content).toMatchInlineSnapshot(`
      "// ============================================================
      // GENERATED SERVER ENTRY POINT
      // Edit Zone: editable — generated once, safe to modify
      // Re-generate with: sysmara build
      // ============================================================

      import { SysmaraServer, SysmaraORM, resolveConfig, parseSpecDirectory, headerActorExtractor, resolveSqliteConnection } from '@sysmara/core';
      import type { DatabaseAdapterConfig } from '@sysmara/core';
      import * as path from 'node:path';

      // Import capability handlers
      import { handleCreateTodo, setOrm as setOrmCreateTodo } from './capabilities/create_todo.js';
      import { handlePublishTodo, setOrm as setOrmPublishTodo } from './capabilities/publish_todo.js';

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

        // Inject ORM into capability handlers
        setOrmCreateTodo(orm);
        setOrmPublishTodo(orm);

        // Create server; the runtime's headerActorExtractor reads X-Actor-Id / X-Actor-Roles.
        // It trusts the client — swap in your own actorExtractor for production auth.
        const port = config.port ?? 3000;
        const host = config.host ?? '0.0.0.0';
        const server = new SysmaraServer({ port, host, actorExtractor: headerActorExtractor });

        // Register routes
        server.post('/todos', 'create_todo', handleCreateTodo);
        server.patch('/todos/:id/publish', 'publish_todo', handlePublishTodo);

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

  it('escapes route paths and capability names', () => {
    const content = generateServerEntry(makeSpecs({
      capabilities: [{ ...makeCapability('get_todo'), route: { method: 'GET', path: "/todos/it's/:id" } }],
    })).content;
    expect(content).toContain("server.get('/todos/it\\'s/:id', 'get_todo', handleGetTodo);");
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

  it('emits one route registration per capability in spec order', () => {
    const lines = generateServerEntry(makeSpecs()).content
      .split('\n')
      .filter((l) => l.startsWith('  server.') && !l.startsWith('  server.onShutdown'));
    expect(lines).toEqual([
      "  server.post('/todos', 'create_todo', handleCreateTodo);",
      "  server.get('/todos/:id', 'get_todo', handleGetTodo);",
      "  server.get('/todos', 'list_todos', handleListTodos);",
      "  server.patch('/todos/:id/complete', 'complete_todo', handleCompleteTodo);",
      "  server.delete('/todos/:id', 'delete_todo', handleDeleteTodo);",
    ]);
  });
});
