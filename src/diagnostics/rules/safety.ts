/**
 * @module diagnostics/rules/safety
 *
 * AX5xx — safe-edit-zone declarations versus the generated manifest.
 */

import type { SystemSpecs, GeneratedManifest, Diagnostic } from '../../types/index.js';
import { isGlob, joinNormalized, matchesGlob, normalizePath } from '../../shared/path-glob.js';
import { diag } from './helpers.js';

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
