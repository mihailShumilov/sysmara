/**
 * @module diagnostics/engine
 *
 * Core diagnostics engine for Sysmara system specifications. Performs seven
 * categories of validation checks (AX1xx through AX7xx) covering duplicate
 * names, reference resolution, boundary violations, orphan detection,
 * safety/manifest consistency, general consistency rules, and capability
 * route collisions. The checks live in `./rules/` (one module per code
 * range) and are aggregated here into a single {@link DiagnosticsReport}.
 */

import { buildTimestamp } from '../shared/build-time.js';
import type { SystemSpecs, GeneratedManifest, Diagnostic, DiagnosticsReport } from '../types/index.js';
import { checkDuplicates } from './rules/duplicates.js';
import { checkReferences } from './rules/references.js';
import { checkBoundaries } from './rules/boundaries.js';
import { checkOrphans } from './rules/orphans.js';
import { checkSafety } from './rules/safety.js';
import { checkConsistency } from './rules/consistency.js';
import {
  checkRoutes,
  checkPolicyEvaluability,
  checkCustomCapabilities,
  checkRecordRouteParams,
  resolveAllCapabilities,
} from './rules/routes.js';

/**
 * Options for {@link runDiagnostics}.
 *
 * @property generatedDir - Directory that generated-manifest paths are
 *   relative to, given relative to the project root (the config's
 *   `generatedDir`). Safe-edit-zone paths are project-root-relative, so
 *   manifest paths are resolved against this directory before matching.
 *   Defaults to `app/generated`.
 */
export interface DiagnosticsOptions {
  generatedDir?: string;
}

/** Default generated directory, matching the runtime config default. */
const DEFAULT_GENERATED_DIR = 'app/generated';

// ── Main Engine ─────────────────────────────────────────────────────

/**
 * Runs all diagnostic checks against the given system specifications and
 * returns a consolidated report.
 *
 * The following check categories are executed in order:
 * - **AX1xx** - Duplicate name detection across entities, capabilities, policies, invariants, modules, and flows.
 * - **AX2xx** - Reference resolution ensuring all cross-references (e.g., capability to entity) resolve to defined items.
 * - **AX3xx** - Module boundary violations including circular dependencies, forbidden dependency usage, and cross-boundary entity access.
 * - **AX4xx** - Orphan detection for entities and capabilities not assigned to modules, and policies without valid capability targets.
 * - **AX5xx** - Safety checks validating consistency between safe-edit-zone declarations and the generated manifest.
 *   (AX505, outdated scaffolded editable files, needs file contents: see `checkScaffoldStamps`, run by `sysmara doctor`.)
 * - **AX6xx** - Consistency checks for self-referencing module dependency declarations (AX601 is retired; allowed/forbidden overlap is AX301).
 * - **AX7xx** - Route checks: capabilities resolving to the same HTTP method and path (AX701);
 *   policy conditions on `resource.*` paths that are never loaded (AX702); custom
 *   capabilities without a declared `operation`, which `sysmara start` answers with 501 (AX703);
 *   record operations whose explicit route has several parameters, none naming the record (AX704).
 *
 * @param specs - The full system specification to validate.
 * @param manifest - An optional generated manifest used for safety checks (AX5xx). If omitted, safety checks are skipped.
 * @param options - Optional settings; `generatedDir` locates manifest paths relative to the project root.
 * @returns A {@link DiagnosticsReport} containing all diagnostics, counts by severity, and a timestamp.
 *
 * @example
 * ```ts
 * const report = runDiagnostics(specs, manifest);
 * if (report.totalErrors > 0) {
 *   console.error(`Found ${report.totalErrors} error(s)`);
 * }
 * ```
 */
export function runDiagnostics(
  specs: SystemSpecs,
  manifest?: GeneratedManifest,
  options: DiagnosticsOptions = {},
): DiagnosticsReport {
  // Resolve every capability once; the AX7xx checks share the result.
  const resolved = resolveAllCapabilities(specs);
  const diagnostics: Diagnostic[] = [
    ...checkDuplicates(specs),
    ...checkReferences(specs),
    ...checkBoundaries(specs),
    ...checkOrphans(specs),
    ...checkSafety(specs, manifest, options.generatedDir ?? DEFAULT_GENERATED_DIR),
    ...checkConsistency(specs),
    ...checkRoutes(specs, resolved),
    ...checkPolicyEvaluability(specs, resolved),
    ...checkCustomCapabilities(specs, resolved),
    ...checkRecordRouteParams(specs, resolved),
  ];

  const totalErrors = diagnostics.filter((d) => d.severity === 'error').length;
  const totalWarnings = diagnostics.filter((d) => d.severity === 'warning').length;
  const totalInfo = diagnostics.filter((d) => d.severity === 'info').length;

  return {
    timestamp: buildTimestamp(),
    totalErrors,
    totalWarnings,
    totalInfo,
    diagnostics,
  };
}
