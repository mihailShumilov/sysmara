/**
 * @module shared/package-version
 * The version of the installed `@sysmara/core` package, read from the
 * package.json that ships with it (`sysmara --version`, scaffold stamps).
 */

import { readFileSync } from 'node:fs';

/**
 * Location of the package manifest relative to this module. Both
 * `src/shared/package-version.ts` and the compiled `dist/shared/package-version.js`
 * sit two levels below the package root.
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
    // Missing or malformed manifest: report an unknown version rather than crash.
  }
  return 'unknown';
}
