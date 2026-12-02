#!/usr/bin/env node
// Time core pipeline stages on generated specs. Requires `npm run build` in core/.
// Usage: node bench.mjs <specProjectDir> [runs=7]
import { performance } from 'node:perf_hooks';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
import { existsSync, readFileSync } from 'node:fs';
function findCore() {
  for (let d of [process.cwd(), here]) {
    for (;;) {
      for (const c of [d, join(d, 'core')]) {
        try { if (JSON.parse(readFileSync(join(c, 'package.json'), 'utf8')).name === '@sysmara/core') return c; } catch {}
      }
      const up = dirname(d); if (up === d) break; d = up;
    }
  }
  return null;
}
const coreDir = findCore();
const coreDist = coreDir && join(coreDir, 'dist/index.js');
if (!coreDist || !existsSync(coreDist)) { console.error('cannot find core/dist — run npm run build in core/'); process.exit(2); }
const core = await import(pathToFileURL(coreDist).href);
const dir = process.argv[2];
const runs = Number(process.argv[3] ?? 7);
if (!dir) { console.error('usage: node bench.mjs <specProjectDir> [runs]'); process.exit(1); }

const { specs, diagnostics } = await core.parseSpecDirectory(join(dir, 'system'));
if (!specs) { console.error('parse failed', diagnostics); process.exit(1); }
const graph = core.buildSystemGraph(specs);
const target = specs.entities[0].name;

const stages = {
  parse: async () => core.parseSpecDirectory(join(dir, 'system')),
  crossValidate: () => core.crossValidate(specs),
  buildGraph: () => core.buildSystemGraph(specs),
  buildMap: () => core.buildSystemMap(specs),
  diagnostics: () => core.runDiagnostics(specs),
  impact: () => core.analyzeImpact(graph, `entity:${target}`, specs),
};
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
console.log(`caps=${specs.capabilities.length} nodes=${graph.nodes.length} edges=${graph.edges.length} runs=${runs}`);
console.log('stage'.padEnd(14), 'median_ms'.padStart(10), 'p95_ms'.padStart(10));
for (const [name, fn] of Object.entries(stages)) {
  await fn(); // warm-up
  const t = [];
  for (let i = 0; i < runs; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  console.log(name.padEnd(14), q(t, 0.5).toFixed(2).padStart(10), q(t, 0.95).toFixed(2).padStart(10));
}
