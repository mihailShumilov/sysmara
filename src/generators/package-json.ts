/**
 * @module generators/package-json
 * Generates package.json with SysMARA npm scripts for the initialized project.
 */

import type { DatabaseProvider } from '../database/adapter.js';
import { readPackageVersion } from '../shared/package-version.js';

/** Matches a semver version (optionally with prerelease/build metadata). */
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Builds the `@sysmara/core` dependency range for a generated project.
 *
 * Uses a caret range anchored at the exact running version. On 0.x releases a
 * caret pins the minor, so anchoring at a stale version (e.g. `^0.6.0`) would
 * install an outdated core; anchoring at the current version keeps new
 * projects on the release that generated them.
 *
 * @param version - The running `@sysmara/core` version.
 * @returns `^<version>`, or `'latest'` when the version is unknown or not semver.
 */
export function coreDependencyRange(version: string): string {
  return SEMVER_PATTERN.test(version) ? `^${version}` : 'latest';
}

/**
 * Path of the compiled server entry, relative to the project root.
 *
 * `sysmara build` writes `app/server.ts`; the generated tsconfig compiles
 * `app/**` with `rootDir: '.'` and `outDir: './dist'`, so `tsc` emits it here.
 */
export const BUILT_SERVER_ENTRY = 'dist/app/server.js';

/** TypeScript compiler range installed as a devDependency of generated projects. */
const TYPESCRIPT_RANGE = '^5.8.3';

/** Node type definitions range installed as a devDependency of generated projects. */
const NODE_TYPES_RANGE = '^22.15.3';

interface GeneratedTextFile {
  path: string;
  content: string;
}

/**
 * Generates a project package.json with SysMARA scripts, dev/prod commands,
 * the @sysmara/core dependency, and the TypeScript toolchain needed to compile
 * the generated `app/server.ts` to {@link BUILT_SERVER_ENTRY}.
 *
 * @param projectName - Name written to the `name` field.
 * @param provider - Database provider; non-sqlite providers get docker scripts.
 * @param coreVersion - `@sysmara/core` version to depend on; defaults to the running package's version.
 * @param options - `implement: false` (from `sysmara init --no-implement`) makes the
 *   build scripts run `sysmara build --no-implement`, so new capabilities keep getting TODO stubs.
 */
export function generatePackageJson(
  projectName: string,
  provider: DatabaseProvider,
  coreVersion: string = readPackageVersion(),
  options: { implement?: boolean } = {},
): GeneratedTextFile {
  const dbUp = provider !== 'sqlite' ? 'docker compose up -d && ' : '';
  const sysmaraBuild = options.implement === false ? 'sysmara build --no-implement' : 'sysmara build';

  const content = JSON.stringify({
    name: projectName,
    version: '0.0.1',
    type: 'module',
    private: true,
    scripts: {
      // SysMARA commands
      'sysmara:build': sysmaraBuild,
      'sysmara:validate': 'sysmara validate',
      'sysmara:compile': 'sysmara compile',
      'sysmara:scaffold': 'sysmara scaffold',
      'sysmara:doctor': 'sysmara doctor',
      'sysmara:graph': 'sysmara graph',
      'sysmara:db:generate': 'sysmara db generate',
      'sysmara:db:migrate': 'sysmara db migrate',
      'sysmara:db:status': 'sysmara db status',
      // Shortcuts: `build` regenerates app/ from the specs, then compiles it to dist/
      build: `${sysmaraBuild} && tsc -p tsconfig.json`,
      typecheck: 'tsc -p tsconfig.json --noEmit',
      validate: 'sysmara validate',
      // Dev and prod: the server runs from the compiled output (works on every Node >= 20).
      // During `dev`, run `npm run watch` in a second terminal to recompile on save.
      dev: `${dbUp}npm run build && node --watch ${BUILT_SERVER_ENTRY}`,
      watch: 'tsc -p tsconfig.json --watch',
      start: `NODE_ENV=production node ${BUILT_SERVER_ENTRY}`,
      ...(provider !== 'sqlite' ? {
        'db:start': 'docker compose up -d',
        'db:stop': 'docker compose down',
        'db:logs': 'docker compose logs -f db',
      } : {}),
    },
    dependencies: {
      '@sysmara/core': coreDependencyRange(coreVersion),
    },
    devDependencies: {
      '@types/node': NODE_TYPES_RANGE,
      typescript: TYPESCRIPT_RANGE,
    },
  }, null, 2) + '\n';

  return { path: 'package.json', content };
}
