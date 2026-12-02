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
