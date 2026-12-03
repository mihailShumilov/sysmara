/**
 * @module shared/build-time
 * The timestamp recorded in build artifacts (`generatedAt` in
 * `.framework/*.json`, `timestamp` in the diagnostics report).
 *
 * Builds are reproducible: when the `SOURCE_DATE_EPOCH` environment variable
 * is set (https://reproducible-builds.org/specs/source-date-epoch/), that
 * instant is used instead of the wall clock, so two builds of the same specs
 * produce byte-identical output. Generated source files never contain a
 * timestamp, so their checksums do not depend on when they were built.
 * Migration file names are the exception: see {@link migrationTimestamp}.
 */

/** Largest epoch (in seconds) a JavaScript `Date` can represent. */
const MAX_EPOCH_SECONDS = 8.64e12;

/**
 * Returns the ISO 8601 timestamp to record in build artifacts.
 *
 * @param env - Environment to read `SOURCE_DATE_EPOCH` from (defaults to `process.env`).
 * @returns `SOURCE_DATE_EPOCH` (whole seconds since the Unix epoch) as an ISO string
 *   when set and non-empty, otherwise the current time.
 * @throws Error if `SOURCE_DATE_EPOCH` is set but is not a non-negative integer.
 */
export function buildTimestamp(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const raw = env.SOURCE_DATE_EPOCH?.trim();
  if (raw === undefined || raw === '') return new Date().toISOString();
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(seconds) || seconds > MAX_EPOCH_SECONDS) {
    throw new Error(`Invalid SOURCE_DATE_EPOCH "${raw}": expected a non-negative integer number of seconds since 1970-01-01T00:00:00Z`);
  }
  return new Date(seconds * 1000).toISOString();
}

/**
 * Returns the `YYYYMMDDHHMMSS` (UTC) stamp that prefixes generated migration
 * file names. Deliberately the wall clock, not `SOURCE_DATE_EPOCH`: migration
 * names must sort by when they were generated, so two migrations generated
 * under the same pinned epoch never collide or reorder.
 *
 * @param now - The instant to format (defaults to the current time).
 * @returns The 14-digit UTC timestamp.
 */
export function migrationTimestamp(now: Date = new Date()): string {
  return now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}
