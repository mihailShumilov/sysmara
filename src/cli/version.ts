/**
 * @module cli/version
 * Resolves the CLI version from the package.json that ships with the package,
 * so `sysmara --version` always matches the installed release.
 */

import { readFileSync } from 'node:fs';

/**
 * Location of the package manifest relative to this module. Both
 * `src/cli/version.ts` and the compiled `dist/cli/version.js` sit two levels
 * below the package root.
 */
const PACKAGE_JSON_URL = new URL('../../package.json', import.meta.url);

/**
 * Reads the `version` field from the package manifest.
 *
 * @param packageJsonUrl - Manifest location; defaults to the package's own package.json.
 * @returns The version string, or `'unknown'` if the manifest cannot be read or has no version.
 */
export function readPackageVersion(packageJsonUrl: URL = PACKAGE_JSON_URL): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(packageJsonUrl, 'utf-8'));
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const { version } = parsed;
      if (typeof version === 'string' && version.length > 0) return version;
    }
  } catch {
    // Missing or malformed manifest: report an unknown version rather than crash the CLI.
  }
  return 'unknown';
}
