/**
 * Complexity guards that do not depend on how fast the machine is.
 *
 * Absolute wall-clock bounds (`expect(ms).toBeLessThan(1500)`) fail on a
 * loaded CI runner and pass on a fast one whatever the complexity. Instead,
 * {@link scalingRatio} times the same operation at sizes `n` and `4n` and
 * returns `t(4n) / t(n)`: about 4 for linear work and about 16 for quadratic
 * work. Guards assert a generous bound (below 8) on the best of several runs.
 */

import { performance } from 'node:perf_hooks';

/** Floor for the small-size time, so a sub-millisecond `t(n)` cannot inflate the ratio. */
const MIN_BASE_MS = 1;

/** Best (lowest) time of `runs` executions of `run`, after one warm-up. */
function bestTime(run: () => unknown, runs: number): number {
  run();
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/**
 * Measures how an operation's time grows when its input grows fourfold.
 *
 * @param prepare - Builds the input of size `n` and returns the operation to time
 *   (input construction is not timed).
 * @param n - The smaller size; choose it so that the operation takes at least a few milliseconds.
 * @param runs - Executions per size; the best one counts.
 * @returns `t(4n) / t(n)` (about 4 for linear work, about 16 for quadratic work).
 */
export function scalingRatio(prepare: (n: number) => () => unknown, n: number, runs = 3): number {
  const small = bestTime(prepare(n), runs);
  const large = bestTime(prepare(4 * n), runs);
  return large / Math.max(small, MIN_BASE_MS);
}

/** The bound complexity guards assert: well above linear (4), well below quadratic (16). */
export const LINEAR_SCALING_BOUND = 8;
