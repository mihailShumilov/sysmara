/**
 * @module diagnostics/rules/safety
 *
 * AX5xx — safe-edit-zone declarations versus the generated manifest, and
 * scaffolded editable files versus the current scaffold layout.
 */

import type { SystemSpecs, GeneratedManifest, Diagnostic } from '../../types/index.js';
import { isGlob, joinNormalized, matchesGlob, normalizePath } from '../../shared/path-glob.js';
import { diag } from './helpers.js';
import { readScaffoldStamp, stampPredates, SCAFFOLD_LAYOUT_VERSION, UPGRADE_GUIDE_URL } from '../../shared/scaffold-stamp.js';

/**
 * Validates consistency between safe-edit-zone declarations and the generated
 * manifest (AX5xx). If no manifest is provided, safety checks are skipped.
 *
 * Zone paths are project-root-relative globs (`**`, `*`, `?`); manifest paths
 * are relative to `generatedDir` and are resolved against it before matching.
 *
 * Checks for:
 * - AX501: A zone declared as `generated` in safe-edit-zones matches no file
 *   in the manifest.
 * - AX502: The zone type declared in safe-edit-zones for an exact (non-glob)
 *   file path does not match the zone type recorded in the manifest.
 *
 * @param specs - The system specifications containing `safeEditZones`.
 * @param manifest - The optional generated manifest to validate against.
 * @param generatedDir - Project-relative directory manifest paths are relative to.
 * @returns An array of warning diagnostics for any safety mismatches found,
 *   or an empty array if the manifest is not provided.
 */
export function checkSafety(
  specs: SystemSpecs,
  manifest: GeneratedManifest | undefined,
  generatedDir: string,
): Diagnostic[] {
  const results: Diagnostic[] = [];

  if (!manifest) return results;

  // Project-root-relative manifest paths -> zone
  const manifestPathMap = new Map<string, string>();
  for (const entry of manifest.files) {
    manifestPathMap.set(joinNormalized(generatedDir, entry.path), entry.zone);
  }
  const manifestPaths = [...manifestPathMap.keys()];

  // AX501: Generated zone matches no file in the manifest
  for (const zone of specs.safeEditZones) {
    if (zone.zone === 'generated' && !manifestPaths.some((p) => matchesGlob(zone.path, p))) {
      results.push(
        diag(
          'AX501',
          'warning',
          `Generated file '${zone.path}' is declared in safe-edit-zones but missing from manifest`,
          'safe-edit-zones',
          `safeEditZones.${zone.path}`,
          `Regenerate the file or update the safe-edit-zone declaration`,
        ),
      );
    }
  }

  // AX502: Inconsistent zone declaration for an exact file path. Globs cover
  // whole directories whose files legitimately mix zones (e.g. editable test
  // scaffolds under a generated directory), so only exact paths are compared.
  for (const zone of specs.safeEditZones) {
    if (isGlob(zone.path)) continue;
    const manifestZone = manifestPathMap.get(normalizePath(zone.path));
    if (manifestZone !== undefined && manifestZone !== zone.zone) {
      results.push(
        diag(
          'AX502',
          'warning',
          `Zone mismatch for '${zone.path}': safe-edit-zone declares '${zone.zone}' but manifest declares '${manifestZone}'`,
          'safe-edit-zones',
          `safeEditZones.${zone.path}`,
          `Align the zone declaration between safe-edit-zones and the generated manifest`,
        ),
      );
    }
  }

  return results;
}

/** A scaffolded editable file as found on disk (path relative to the project root). */
export interface ScaffoldedFile {
  path: string;
  content: string;
}

/**
 * Checks scaffolded editable files for an outdated layout (AX505).
 *
 * Every file `sysmara build` scaffolds (entities, capabilities, policies,
 * invariants, services, `app/server.ts`) carries a
 * `// Scaffolded-By: @sysmara/core@<version>` stamp. A file without one, or
 * stamped by a release older than {@link SCAFFOLD_LAYOUT_VERSION}, was written
 * for an older layout — e.g. a 0.8 handler with its spec data inlined, or a
 * 0.8 `server.ts` with a fixed route list — and does not follow spec edits.
 * Files are never rewritten automatically, since they may hold user edits.
 *
 * @param files - The scaffolded files that exist, in the order to report them.
 * @param layoutVersion - The current layout version (default {@link SCAFFOLD_LAYOUT_VERSION}).
 * @returns One AX505 warning per outdated file.
 */
export function checkScaffoldStamps(
  files: readonly ScaffoldedFile[],
  layoutVersion: string = SCAFFOLD_LAYOUT_VERSION,
): Diagnostic[] {
  const results: Diagnostic[] = [];
  for (const file of files) {
    const stamp = readScaffoldStamp(file.content);
    if (stamp !== null && !stampPredates(stamp, layoutVersion)) continue;
    const origin = stamp === null
      ? 'has no Scaffolded-By stamp (scaffolded before @sysmara/core 0.9.0)'
      : `was scaffolded by @sysmara/core@${stamp}`;
    results.push(
      diag(
        'AX505',
        'warning',
        `Editable file '${file.path}' ${origin}; the current scaffold layout is ${layoutVersion}`,
        'scaffold',
        file.path,
        `Move '${file.path}' aside, run "sysmara build" to scaffold the current layout, then port your edits into it. See ${UPGRADE_GUIDE_URL}`,
      ),
    );
  }
  return results;
}
