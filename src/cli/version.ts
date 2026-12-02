/**
 * @module cli/version
 * The CLI version comes from the package's own package.json so that it can
 * never drift from what the release workflow publishes (`npm version`
 * bumps package.json only).
 */

import { readFileSync } from 'node:fs';

/**
 * Read the `version` field of @sysmara/core's package.json. Resolved
 * relative to this module: `src/cli/` in a checkout and `dist/cli/` in the
 * published package both sit two levels below package.json.
 *
 * @param packageJsonUrl - Override for tests.
 * @returns The version string, or `'0.0.0-unknown'` if it cannot be read.
 */
export function readCliVersion(packageJsonUrl: URL = new URL('../../package.json', import.meta.url)): string {
  try {
    const pkg = JSON.parse(readFileSync(packageJsonUrl, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' && pkg.version.length > 0 ? pkg.version : '0.0.0-unknown';
  } catch {
    return '0.0.0-unknown';
  }
}
