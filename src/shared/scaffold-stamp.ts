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
