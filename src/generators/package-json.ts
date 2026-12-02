/**
 * @module generators/package-json
 * Generates package.json with SysMARA npm scripts for the initialized project.
 */

import type { DatabaseProvider } from '../database/adapter.js';
import { readPackageVersion } from '../cli/version.js';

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

interface GeneratedTextFile {
  path: string;
  content: string;
}

/**
 * Generates a project package.json with SysMARA scripts, dev/prod commands,
 * and the @sysmara/core dependency.
 *
 * @param projectName - Name written to the `name` field.
 * @param provider - Database provider; non-sqlite providers get docker scripts.
 * @param coreVersion - `@sysmara/core` version to depend on; defaults to the running package's version.
 */
export function generatePackageJson(
  projectName: string,
  provider: DatabaseProvider,
  coreVersion: string = readPackageVersion(),
): GeneratedTextFile {
  const dbUp = provider !== 'sqlite' ? 'docker compose up -d && ' : '';

  const content = JSON.stringify({
    name: projectName,
    version: '0.0.1',
    type: 'module',
    private: true,
    scripts: {
      // SysMARA commands
      'sysmara:build': 'sysmara build',
      'sysmara:validate': 'sysmara validate',
      'sysmara:compile': 'sysmara compile',
      'sysmara:scaffold': 'sysmara scaffold',
      'sysmara:doctor': 'sysmara doctor',
      'sysmara:graph': 'sysmara graph',
      'sysmara:db:generate': 'sysmara db generate',
      'sysmara:db:migrate': 'sysmara db migrate',
      'sysmara:db:status': 'sysmara db status',
      // Shortcuts
      build: 'sysmara build',
      validate: 'sysmara validate',
      // Dev and prod
      dev: `${dbUp}sysmara build && node --watch app/server.js`,
      start: 'NODE_ENV=production node app/server.js',
      ...(provider !== 'sqlite' ? {
        'db:start': 'docker compose up -d',
        'db:stop': 'docker compose down',
        'db:logs': 'docker compose logs -f db',
      } : {}),
    },
    dependencies: {
      '@sysmara/core': coreDependencyRange(coreVersion),
    },
  }, null, 2) + '\n';

  return { path: 'package.json', content };
}
