/**
 * @module cli/fs-batch
 * Batched filesystem writes for CLI commands that emit many generated files.
 * Each unique parent directory is created once, and file I/O runs through a
 * bounded-concurrency pool. Results are reported in input order, so callers
 * see the same output as a sequential loop.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** Maximum number of in-flight filesystem operations. */
export const WRITE_CONCURRENCY = 64;

/** A file to write: absolute path and UTF-8 content. */
export interface BatchFile {
  path: string;
  content: string;
}

/**
 * Runs `task` for each item with at most `concurrency` tasks in flight.
 * Stops starting new tasks after the first failure and rethrows that failure.
 */
async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await task(items[index] as T, index);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/** Creates every unique parent directory of `filePaths` once, shallowest first. */
async function ensureParentDirs(filePaths: readonly string[]): Promise<void> {
  const dirs = [...new Set(filePaths.map((p) => path.dirname(p)))].sort();
  await runPool(dirs, WRITE_CONCURRENCY, (dir) => fs.mkdir(dir, { recursive: true }));
}

/**
 * Writes all files, creating parent directories as needed. If the same path
 * appears more than once, the last entry wins, as with a sequential loop.
 */
export async function writeFilesBatched(files: readonly BatchFile[]): Promise<void> {
  const lastByPath = new Map<string, string>();
  for (const file of files) lastByPath.set(file.path, file.content);
  const unique = [...lastByPath].map(([p, content]) => ({ path: p, content }));
  await ensureParentDirs(unique.map((f) => f.path));
  await runPool(unique, WRITE_CONCURRENCY, (f) => fs.writeFile(f.path, f.content, 'utf-8'));
}

/**
 * Writes each file that does not already exist and leaves existing files untouched.
 * Returns, in input order, whether each entry was written. A repeated path counts
 * as existing after its first occurrence, matching a sequential check-then-write loop.
 */
export async function writeMissingFilesBatched(files: readonly BatchFile[]): Promise<boolean[]> {
  const exists = await runPool(files, WRITE_CONCURRENCY, async (f) => {
    try {
      await fs.stat(f.path);
      return true;
    } catch {
      return false;
    }
  });

  const seen = new Set<string>();
  const toWrite: BatchFile[] = [];
  const written = files.map((f, i) => {
    const firstOccurrence = !seen.has(f.path);
    seen.add(f.path);
    if (exists[i] || !firstOccurrence) return false;
    toWrite.push(f);
    return true;
  });

  await ensureParentDirs(toWrite.map((f) => f.path));
  await runPool(toWrite, WRITE_CONCURRENCY, (f) => fs.writeFile(f.path, f.content, 'utf-8'));
  return written;
}
