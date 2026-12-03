import { readFileSync } from 'node:fs';
import { generatePackageJson, coreDependencyRange, BUILT_SERVER_ENTRY } from '../../src/generators/package-json.js';

const CURRENT_VERSION = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as { version: string }
).version;

/** Minimal caret-range check (npm semantics for ^X.Y.Z, release versions only). */
function caretSatisfies(range: string, version: string): boolean {
  const m = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
  const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m || !v) return false;
  const [rMaj, rMin, rPat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [vMaj, vMin, vPat] = [Number(v[1]), Number(v[2]), Number(v[3])];
  if (vMaj !== rMaj) return false;
  if (rMaj === 0 && vMin !== rMin) return false;
  if (vMin !== rMin) return vMin > rMin;
  return vPat >= rPat;
}
import { generateReadme } from '../../src/generators/readme.js';

describe('generatePackageJson', () => {
  it('includes sysmara scripts', () => {
    const result = generatePackageJson('my-app', 'postgresql');
    const pkg = JSON.parse(result.content);
    expect(pkg.scripts.build).toBe('sysmara build && tsc -p tsconfig.json');
    expect(pkg.scripts.validate).toBe('sysmara validate');
    expect(pkg.scripts['sysmara:doctor']).toBe('sysmara doctor');
    expect(pkg.scripts['sysmara:compile']).toBe('sysmara compile');
  });

  it('implement: false keeps --no-implement in both build scripts', () => {
    const pkg = JSON.parse(generatePackageJson('my-app', 'sqlite', '1.0.0', { implement: false }).content);
    expect(pkg.scripts['sysmara:build']).toBe('sysmara build --no-implement');
    expect(pkg.scripts.build).toBe('sysmara build --no-implement && tsc -p tsconfig.json');
    const def = JSON.parse(generatePackageJson('my-app', 'sqlite', '1.0.0').content);
    expect(def.scripts['sysmara:build']).toBe('sysmara build');
  });

  it('includes dev and start commands', () => {
    const result = generatePackageJson('my-app', 'postgresql');
    const pkg = JSON.parse(result.content);
    expect(pkg.scripts.dev).toContain('docker compose up -d');
    expect(pkg.scripts.dev).toContain('node --watch');
    expect(pkg.scripts.start).toContain('NODE_ENV=production');
  });

  it('runs the compiled server, never the TypeScript source', () => {
    const pkg = JSON.parse(generatePackageJson('my-app', 'sqlite').content);
    expect(pkg.scripts.build).toBe('sysmara build && tsc -p tsconfig.json');
    expect(pkg.scripts.start).toBe(`NODE_ENV=production node ${BUILT_SERVER_ENTRY}`);
    expect(pkg.scripts.dev).toBe(`npm run build && node --watch ${BUILT_SERVER_ENTRY}`);
    expect(pkg.scripts.watch).toBe('tsc -p tsconfig.json --watch');
    expect(pkg.scripts.typecheck).toBe('tsc -p tsconfig.json --noEmit');
    for (const script of Object.values(pkg.scripts as Record<string, string>)) {
      expect(script).not.toMatch(/(^|\s)app\/server\.(js|ts)/);
    }
    expect(BUILT_SERVER_ENTRY).toBe('dist/app/server.js');
  });

  it('installs the TypeScript toolchain as devDependencies', () => {
    const pkg = JSON.parse(generatePackageJson('my-app', 'sqlite').content);
    expect(pkg.devDependencies.typescript).toMatch(/^\^5\./);
    expect(pkg.devDependencies['@types/node']).toMatch(/^\^\d+\./);
    expect(pkg.dependencies.typescript).toBeUndefined();
  });

  it('includes db commands for postgresql', () => {
    const result = generatePackageJson('my-app', 'postgresql');
    const pkg = JSON.parse(result.content);
    expect(pkg.scripts['db:start']).toBe('docker compose up -d');
    expect(pkg.scripts['db:stop']).toBe('docker compose down');
  });

  it('omits db commands for sqlite', () => {
    const result = generatePackageJson('my-app', 'sqlite');
    const pkg = JSON.parse(result.content);
    expect(pkg.scripts['db:start']).toBeUndefined();
    expect(pkg.scripts['db:stop']).toBeUndefined();
    expect(pkg.scripts.dev).not.toContain('docker compose');
  });

  it('includes sysmara/core dependency', () => {
    const result = generatePackageJson('my-app', 'postgresql');
    const pkg = JSON.parse(result.content);
    expect(pkg.dependencies['@sysmara/core']).toBeDefined();
  });

  it('depends on a range that the running @sysmara/core version satisfies', () => {
    const result = generatePackageJson('my-app', 'postgresql');
    const pkg = JSON.parse(result.content);
    const range: string = pkg.dependencies['@sysmara/core'];
    expect(range).toBe(`^${CURRENT_VERSION}`);
    expect(caretSatisfies(range, CURRENT_VERSION)).toBe(true);
    expect(caretSatisfies('^0.6.0', CURRENT_VERSION)).toBe(false);
  });

  it('accepts an explicit core version', () => {
    const pkg = JSON.parse(generatePackageJson('my-app', 'sqlite', '1.2.3').content);
    expect(pkg.dependencies['@sysmara/core']).toBe('^1.2.3');
  });
});

describe('coreDependencyRange', () => {
  it('builds a caret range from a release version', () => {
    expect(coreDependencyRange('0.8.3')).toBe('^0.8.3');
  });

  it('keeps prerelease tags so the prerelease itself satisfies the range', () => {
    expect(coreDependencyRange('1.0.0-beta.2')).toBe('^1.0.0-beta.2');
  });

  it('falls back to "latest" when the version is unknown or malformed', () => {
    expect(coreDependencyRange('unknown')).toBe('latest');
    expect(coreDependencyRange('')).toBe('latest');
    expect(coreDependencyRange('not.a.version')).toBe('latest');
  });
});

describe('generateReadme', () => {
  it('includes project name and framework reference', () => {
    const result = generateReadme('my-api', 'postgresql', 'sysmara-orm');
    expect(result.path).toBe('README.md');
    expect(result.content).toContain('# my-api');
    expect(result.content).toContain('SysMARA');
  });

  it('includes Docker instructions for postgresql', () => {
    const result = generateReadme('my-api', 'postgresql', 'sysmara-orm');
    expect(result.content).toContain('docker compose up -d');
    expect(result.content).toContain('PostgreSQL');
    expect(result.content).toContain('db:start');
  });

  it('omits Docker db instructions for sqlite', () => {
    const result = generateReadme('my-api', 'sqlite', 'sysmara-orm');
    expect(result.content).not.toContain('docker compose up -d');
    expect(result.content).not.toContain('db:start');
  });

  it('includes project structure section', () => {
    const result = generateReadme('my-api', 'postgresql', 'sysmara-orm');
    expect(result.content).toContain('Project Structure');
    expect(result.content).toContain('system/');
    expect(result.content).toContain('app/');
  });

  it('includes available commands table', () => {
    const result = generateReadme('my-api', 'postgresql', 'sysmara-orm');
    expect(result.content).toContain('npm run dev');
    expect(result.content).toContain('npm start');
    expect(result.content).toContain('npm run build');
  });
});
