/**
 * @module benchmarks/adapters/base
 *
 * Shared HTTP helpers for model adapters. Adapters intentionally use the
 * raw provider HTTP APIs (not their SDKs) to avoid adding heavyweight
 * dependencies to @sysmara/core. The Node 20+ runtime requirement gives
 * us global fetch.
 *
 * loadDotEnv() reads benchmarks/.env so credentials never need to live
 * in shell rc files. This is the standard format: KEY=VALUE per line,
 * lines starting with '#' are comments, surrounding quotes stripped.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Read benchmarks/.env (or a file pointed at by SYSMARA_BENCH_ENV) and
 * inject its KEY=VALUE pairs into process.env. Idempotent.
 */
export function loadDotEnv(cwd: string = process.cwd()): void {
  const envPath = process.env.SYSMARA_BENCH_ENV ?? path.join(cwd, 'benchmarks', '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

/** Read an environment variable, throwing a descriptive error when missing. */
export function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value || value.length === 0) {
    throw new Error(
      `Missing environment variable ${key}. Add it to core/benchmarks/.env or export it before running.`,
    );
  }
  return value;
}

/**
 * POST JSON to a URL and parse the JSON response. Throws on non-2xx with
 * the response body included so adapter errors are diagnosable in CI logs.
 */
export async function postJson<T>(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '<unreadable>');
    throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 500)}`);
  }
  return (await res.json()) as T;
}
