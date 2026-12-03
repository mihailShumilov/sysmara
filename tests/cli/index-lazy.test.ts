import { readFileSync } from 'node:fs';

describe('cli entry point', () => {
  const source = readFileSync(new URL('../../src/cli/index.ts', import.meta.url), 'utf-8');
  const staticImports = source.match(/^import\s[^;]*?from\s+'[^']+';/gms) ?? [];

  it('loads command modules and the config loader lazily', () => {
    // --version and --help must not pay for importing every command (startup ~64 ms -> ~24 ms).
    const eager = staticImports.filter((line) => !line.startsWith('import type') && /'\.\/commands\/|runtime\/config/.test(line));
    expect(eager).toEqual([]);
    expect(source).toContain("import('./commands/build.js')");
  });
});
