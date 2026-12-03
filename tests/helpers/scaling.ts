/**
 * Complexity guards that do not depend on how fast the machine is.
 *
 * Absolute wall-clock bounds (`expect(ms).toBeLessThan(1500)`) fail on a
 * loaded CI runner and pass on a fast one whatever the complexity. Instead,
 * {@link scalingRatio} times the same operation at sizes `n` and `4n` and
 * returns `t(4n) / t(n)`: about 4 for linear work and about 16 for quadratic
 * work. Guards assert a generous bound (below 8) on the best of several
 * interleaved runs.
 */

import { performance } from 'node:perf_hooks';

/** Floor for the small-size time, so a sub-millisecond `t(n)` cannot inflate the ratio. */
const MIN_BASE_MS = 1;

/** The bound complexity guards assert: well above linear (4), well below quadratic (16). */
export const LINEAR_SCALING_BOUND = 8;

/** The time one execution of `run` takes. */
function timeOnce(run: () => unknown): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

/**
 * Measures how an operation's time grows when its input grows fourfold.
 *
 * @param prepare - Builds the input of size `n` and returns the operation to time
 *   (input construction is not timed).
 * @param n - The smaller size; choose it so that the operation takes at least a few milliseconds.
 * @param runs - Executions per size (interleaved); the best one counts.
 * @returns `t(4n) / t(n)` (about 4 for linear work, about 16 for quadratic work);
 *   the lowest of up to three measurements, stopping at the first below the bound.
 */
export function scalingRatio(prepare: (n: number) => () => unknown, n: number, runs = 5): number {
  const runSmall = prepare(n);
  const runLarge = prepare(4 * n);
  // A GC pause or a burst of load from parallel test files can still land on
  // the large size only. Quadratic work is slow on every attempt, so measuring
  // again and keeping the lowest ratio removes noise without hiding a regression.
  let ratio = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < ATTEMPTS && ratio >= LINEAR_SCALING_BOUND; attempt++) {
    ratio = Math.min(ratio, measureRatio(runSmall, runLarge, runs));
  }
  return ratio;
}

/** Attempts {@link scalingRatio} makes before it reports a ratio at or above the bound. */
const ATTEMPTS = 3;

/** One interleaved measurement of `t(large) / t(small)`, best of `runs` per size. */
function measureRatio(runSmall: () => unknown, runLarge: () => unknown, runs: number): number {
  // Warm up both, then interleave the sizes so load slows both alike.
  runSmall();
  runLarge();
  let small = Number.POSITIVE_INFINITY;
  let large = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i++) {
    small = Math.min(small, timeOnce(runSmall));
    large = Math.min(large, timeOnce(runLarge));
  }
  return large / Math.max(small, MIN_BASE_MS);
}

