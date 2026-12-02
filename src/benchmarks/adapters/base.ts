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
 * Default output-token cap per request. Large enough that complete
 * implementation files (and, for thinking models, reasoning tokens) are not
 * truncated. Override per run with RunConfig.maxOutputTokens / --max-tokens.
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 16000;

/** Default sampling temperature. Override with RunConfig.temperature / --temperature. */
export const DEFAULT_TEMPERATURE = 0;

/** Environment variables whose values are provider credentials. */
const SECRET_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEY',
] as const;

const REDACTED = '[redacted]';

/**
 * Strip anything credential-bearing from a URL before it is logged or
 * persisted: userinfo (`user:pass@`), the whole query string and the
 * fragment. Scheme, host and path are kept so errors stay diagnosable.
 */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    const userinfo = u.username || u.password ? `${REDACTED}@` : '';
    const search = u.search ? `?${REDACTED}` : '';
    const hash = u.hash ? `#${REDACTED}` : '';
    return `${u.protocol}//${userinfo}${u.host}${u.pathname}${search}${hash}`;
  } catch {
    // Not a parseable URL: conservatively cut at the first ? or #.
    const cut = url.search(/[?#]/);
    return cut === -1 ? url : `${url.slice(0, cut)}?${REDACTED}`;
  }
}

/**
 * Defense-in-depth scrubber for any text that may end up in logs or in
 * benchmarks/results (error messages, provider error bodies). Removes:
 *  - query strings / userinfo / fragments of every http(s) URL;
 *  - the literal values of the provider key environment variables;
 *  - common credential shapes (Bearer tokens, `*-api-key: value`,
 *    `sk-...` and `AIza...` keys).
 */
export function redactSecrets(text: string): string {
  let out = text.replace(/\bhttps?:\/\/[^\s"'<>`]+/g, (m) => redactUrl(m));
  for (const key of SECRET_ENV_KEYS) {
    const value = process.env[key];
    if (value && value.length >= 8) {
      out = out.split(value).join(REDACTED);
    }
  }
  out = out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    .replace(/((?:x-goog-api-key|x-api-key|api[_-]?key)\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{6,}/gi, `$1${REDACTED}`)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, REDACTED)
    .replace(/\bAIza[0-9A-Za-z_-]{10,}/g, REDACTED);
  return out;
}

/**
 * POST JSON to a URL and parse the JSON response. Throws on non-2xx with
 * the (truncated) response body included so adapter errors are
 * diagnosable. Every thrown message passes through {@link redactSecrets}:
 * credentials must never reach logs or raw/*.meta.json. Adapters must
 * send credentials in headers, never in the URL.
 */
export async function postJson<T>(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(redactSecrets(`request to ${redactUrl(url)} failed: ${(err as Error).message}`));
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '<unreadable>');
    throw new Error(redactSecrets(`HTTP ${res.status} from ${redactUrl(url)}: ${text.slice(0, 500)}`));
  }
  return (await res.json()) as T;
}
