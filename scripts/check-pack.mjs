#!/usr/bin/env node
/**
 * @module scripts/check-pack
 * Publishing guard: runs `npm pack --dry-run --json` and fails when the tarball
 * would contain anything other than built output and the allowed top-level docs.
 * Secrets such as `benchmarks/.env` must never reach the npm registry.
 */
import { execFileSync } from 'node:child_process';

const ALLOWED_TOP_LEVEL = new Set([
  'package.json',
  'README.md',
  'LICENSE',
  'BOOTSTRAP.md',
  'CHANGELOG.md',
]);

const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  encoding: 'utf-8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
const parsed = JSON.parse(raw);
const files = (parsed[0]?.files ?? []).map((f) => f.path);

const offending = files.filter((path) => {
  if (/(^|\/)\.env(\.|$)/.test(path)) return true;
  if (path.startsWith('dist/benchmarks/')) return true;
  if (path.startsWith('dist/')) return false;
  return !ALLOWED_TOP_LEVEL.has(path);
});

if (files.length === 0) {
  console.error('check-pack: npm pack reported no files (did the build run?)');
  process.exit(1);
}
if (!files.some((p) => p === 'dist/cli/index.js')) {
  console.error('check-pack: dist/cli/index.js (the bin) is missing from the tarball');
  process.exit(1);
}
if (offending.length > 0) {
  console.error('check-pack: tarball contains files outside the publish whitelist:');
  for (const p of offending) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-pack: OK (${files.length} files)`);
