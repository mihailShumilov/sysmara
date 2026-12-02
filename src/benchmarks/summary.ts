/**
 * @module benchmarks/summary
 *
 * Aggregates audited cells into the (condition, model) matrix written to
 * summary.json. Shared by the runner and `sysmara benchmark summarize` so
 * both produce identical numbers.
 *
 * Errored cells (adapter error or empty response) are excluded from the
 * mean and counted in `cellsErrored`. A row where every cell errored has
 * `meanViolationRate: null` and `missing: true` — it must be rendered as
 * missing data, never as 0%.
 */

import type { AuditedCell, Condition, MatrixRow, ModelTarget } from './types.js';

/** Marker the runner writes at the top of every dry-run response. */
export const DRY_RUN_MARKER = '// DRY RUN';

/** True when a response contains no scorable text. */
export function isEmptyResponse(response: string): boolean {
  return response.trim().length === 0;
}

export function buildMatrix(
  cells: AuditedCell[],
  conditions: Condition[],
  models: ModelTarget[],
): MatrixRow[] {
  const matrix: MatrixRow[] = [];
  for (const condition of conditions) {
    for (const model of models) {
      const subset = cells.filter(
        (c) =>
          c.condition === condition &&
          c.model.id === model.id &&
          c.model.provider === model.provider,
      );
      const scored = subset.filter(
        (c): c is AuditedCell & { violationRate: number } => c.ok && c.violationRate !== null,
      );
      const meanViolationRate =
        scored.length > 0 ? scored.reduce((s, c) => s + c.violationRate, 0) / scored.length : null;
      matrix.push({
        condition,
        model,
        meanViolationRate,
        missing: meanViolationRate === null,
        cellsTotal: subset.length,
        cellsScored: scored.length,
        tasksPassing: scored.filter((c) => c.violationRate === 0).length,
        tasksWithViolations: scored.filter((c) => c.violationRate > 0).length,
        cellsErrored: subset.length - scored.length,
      });
    }
  }
  return matrix;
}

/** Render a matrix row's violation rate for terminal output. */
export function formatViolationRate(row: MatrixRow): string {
  return row.meanViolationRate === null
    ? 'n/a (all cells errored)'
    : `${(row.meanViolationRate * 100).toFixed(1)}%`;
}
