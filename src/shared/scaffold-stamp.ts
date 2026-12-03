/**
 * @module shared/scaffold-stamp
 * The `// Scaffolded-By: @sysmara/core@<version>` line every scaffolded
 * editable file carries (entities, capabilities, policies, invariants,
 * services, `app/server.ts`).
 *
 * It records which release wrote the file, so `sysmara doctor` (AX505) can
 * point at editable files written by an older release whose layout has since
 * changed. It holds the version only — no timestamp — so builds stay
 * reproducible.
 */

/**
 * The release that introduced the current layout of scaffolded editable
 * files (0.9.0: handlers, policies, services and server.ts read spec data
 * from the generated wiring). Files stamped by an older release, or not
 * stamped at all, predate it — AX505. Bump this only when a release changes
 * what scaffolded files must look like, not on every release.
 */
export const SCAFFOLD_LAYOUT_VERSION = '0.9.0';

/** Where AX505 sends users: how to bring editable files up to the current layout. */
export const UPGRADE_GUIDE_URL = 'https://sysmara.com/docs/guides/upgrading/';

/** The package whose version the stamp records. */
const STAMP_PACKAGE = '@sysmara/core';

const STAMP_PATTERN = /^\/\/ Scaffolded-By: @sysmara\/core@(\S+)[ \t]*$/m;

/** The stamp line for a version: `// Scaffolded-By: @sysmara/core@0.9.0`. */
export function scaffoldStamp(version: string): string {
  return `// Scaffolded-By: ${STAMP_PACKAGE}@${version}`;
}

/**
 * Adds the stamp to scaffolded file content: inside the leading comment
 * banner, right after its `// Edit Zone:` line, or as the first line when the
 * file has no banner. Content that already carries a stamp is returned as is.
 *
 * @param content - The scaffolded source.
 * @param version - The `@sysmara/core` version writing it.
 * @returns The stamped source.
 */
export function stampScaffold(content: string, version: string): string {
  if (readScaffoldStamp(content) !== null) return content;
  const stamp = scaffoldStamp(version);
  const lines = content.split('\n');
  const zoneLine = lines.findIndex((line) => line.startsWith('// Edit Zone:'));
  if (zoneLine === -1) return `${stamp}\n${content}`;
  lines.splice(zoneLine + 1, 0, stamp);
  return lines.join('\n');
}

/**
 * The version recorded by a file's stamp.
 *
 * @param content - File content.
 * @returns The stamped version, or `null` when the file has no stamp.
 */
export function readScaffoldStamp(content: string): string | null {
  return STAMP_PATTERN.exec(content)?.[1] ?? null;
}

/** The numeric `major.minor.patch` of a version (`0.9.0-rc.1` → `[0, 9, 0]`), or `null` when it has none. */
function versionCore(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Whether a stamped version predates a layout version, comparing
 * `major.minor.patch` only — prereleases of a release share its layout
 * (`0.9.0-0` is not older than `0.9.0`).
 *
 * @param stamped - The version in a file's stamp.
 * @param layout - The layout version (default {@link SCAFFOLD_LAYOUT_VERSION}).
 * @returns `true` when `stamped` is older; `false` when it is the same or newer,
 *   or either version is not `x.y.z`.
 */
export function stampPredates(stamped: string, layout: string = SCAFFOLD_LAYOUT_VERSION): boolean {
  const a = versionCore(stamped);
  const b = versionCore(layout);
  if (a === null || b === null) return false;
  for (let i = 0; i < 3; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}
