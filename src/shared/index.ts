/**
 * @module shared
 *
 * Small, dependency-free helpers shared by several subsystems (diagnostics,
 * safety). Nothing here depends on other SysMARA modules.
 */

export { normalizePath, joinNormalized, globToRegExp, matchesGlob, isGlob } from './path-glob.js';
