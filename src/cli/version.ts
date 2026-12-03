/**
 * @module cli/version
 * Resolves the CLI version from the package.json that ships with the package,
 * so `sysmara --version` always matches the installed release.
 */

export { readPackageVersion } from '../shared/package-version.js';
