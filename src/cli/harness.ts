/**
 * @module cli/harness
 *
 * The benchmark harness (`src/benchmarks/`, `sysmara benchmark ...`) is a
 * research tool that lives in the source repository only: it is excluded
 * from the published @sysmara/core package (see .npmignore). The CLI loads
 * it lazily so that a missing harness affects only the `benchmark`
 * command, with a clear message, instead of breaking the whole CLI.
 */

/** Message shown when `sysmara benchmark` runs from the published package. */
export const HARNESS_MISSING_MESSAGE = [
  'The benchmark harness is not included in the published @sysmara/core package.',
  'Run it from a source checkout instead:',
  '  git clone https://github.com/mihailShumilov/sysmara && cd sysmara',
  '  npm ci && npm run build && node dist/cli/index.js benchmark list',
  'See benchmarks/README.md for details.',
].join('\n');

/**
 * True when `err` is the module-resolution failure caused by the harness
 * files being absent (as opposed to an error raised while running it).
 */
export function isHarnessMissingError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as NodeJS.ErrnoException).code;
  if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') return false;
  return /[\\/](benchmarks[\\/]|cli[\\/]commands[\\/](benchmark|scalability)\.js)/.test(err.message);
}

/**
 * Import a harness module. Returns null (after printing
 * {@link HARNESS_MISSING_MESSAGE}) when the harness is not installed;
 * rethrows any other error.
 */
export async function loadHarness<T>(
  loader: () => Promise<T>,
  report: (msg: string) => void = (m) => console.error(m),
): Promise<T | null> {
  try {
    return await loader();
  } catch (err) {
    if (isHarnessMissingError(err)) {
      report(HARNESS_MISSING_MESSAGE);
      return null;
    }
    throw err;
  }
}
