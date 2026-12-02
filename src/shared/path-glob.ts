/**
 * @module shared/path-glob
 *
 * Minimal, dependency-free path normalization and glob matching used to
 * resolve safe-edit-zone declarations (project-root-relative globs such as
 * `app/generated/**`) against generated-manifest paths. Shared by the
 * diagnostics engine (AX5xx) and the safety zone validator.
 *
 * Supported glob syntax:
 * - `**` matches any number of path segments, including none
 *   (`a/**` matches `a`, `a/b` and `a/b/c`; `a/**\/c` matches `a/c` and `a/b/c`).
 * - `*` matches any run of characters within a single segment (no `/`).
 * - `?` matches exactly one character within a segment.
 *
 * Every other character matches literally.
 */

/**
 * Normalizes a project-relative path for comparison: converts backslashes to
 * `/`, drops `.` segments (including a leading `./`), collapses repeated
 * slashes and removes leading and trailing slashes.
 *
 * @param p - The path to normalize.
 * @returns The normalized path (`''` for the project root).
 */
export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/');
}

/**
 * Joins path segments and normalizes the result with {@link normalizePath}.
 *
 * @param parts - Path segments to join.
 * @returns The normalized joined path.
 */
export function joinNormalized(...parts: string[]): string {
  return normalizePath(parts.join('/'));
}

function escapeRegExp(ch: string): string {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

/**
 * Compiles a glob pattern into an anchored regular expression. The pattern
 * is normalized with {@link normalizePath} first.
 *
 * @param pattern - The glob pattern.
 * @returns A regular expression matching normalized paths.
 */
export function globToRegExp(pattern: string): RegExp {
  const segments = normalizePath(pattern).split('/');
  let source = '';
  let joinWithSlash = false;
  segments.forEach((segment, index) => {
    const isLast = index === segments.length - 1;
    if (segment === '**') {
      if (isLast) {
        // Trailing `**`: the directory itself or anything below it.
        source += index === 0 ? '.*' : '(?:/.*)?';
      } else {
        // Inner or leading `**`: zero or more whole segments.
        source += `${joinWithSlash ? '/' : ''}(?:[^/]+/)*`;
        joinWithSlash = false;
      }
      return;
    }
    let part = '';
    for (const ch of segment) {
      if (ch === '*') part += '[^/]*';
      else if (ch === '?') part += '[^/]';
      else part += escapeRegExp(ch);
    }
    source += `${joinWithSlash ? '/' : ''}${part}`;
    joinWithSlash = true;
  });
  return new RegExp(`^${source}$`);
}

/**
 * Tests whether a path matches a glob pattern. Both are normalized first.
 *
 * @param pattern - The glob pattern (e.g. `app/generated/**`).
 * @param path - The path to test (e.g. `./app/generated/routes/a.ts`).
 * @returns `true` when the path matches the pattern.
 */
export function matchesGlob(pattern: string, path: string): boolean {
  return globToRegExp(pattern).test(normalizePath(path));
}

/**
 * Returns `true` when the pattern contains glob metacharacters.
 *
 * @param pattern - The pattern to inspect.
 */
export function isGlob(pattern: string): boolean {
  return /[*?]/.test(pattern);
}
