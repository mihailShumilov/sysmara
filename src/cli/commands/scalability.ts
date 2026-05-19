/**
 * @module cli/commands/scalability
 *
 * `sysmara benchmark scalability` — generates synthetic specs at multiple
 * scales and writes a JSON record under core/benchmarks/results/scalability/.
 * Reproducible: the synthetic generator is deterministic per scale.
 *
 * Usage:
 *   sysmara benchmark scalability                              # default scales 10,50,100,500,1000,5000
 *   sysmara benchmark scalability --scales 50,500,5000
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { runScalabilitySweep } from '../../benchmarks/scalability.js';

const DEFAULT_SCALES = [10, 50, 100, 500, 1000, 5000];

export async function commandBenchmarkScalability(
  cwd: string,
  flags: Record<string, string>,
): Promise<void> {
  const scales = flags.scales
    ? flags.scales
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
    : DEFAULT_SCALES;
  console.log(`Running scalability sweep at scales: ${scales.join(', ')}`);
  const results = await runScalabilitySweep(scales);

  const outDir = path.join(cwd, 'benchmarks', 'results', 'scalability');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = path.join(outDir, `${stamp}.json`);
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2) + '\n');

  console.log('\n=== Scalability matrix ===');
  console.log(
    'caps'.padEnd(8) +
      'nodes'.padEnd(8) +
      'edges'.padEnd(8) +
      'parse'.padEnd(10) +
      'buildG'.padEnd(10) +
      'buildSM'.padEnd(10) +
      'bfsP50'.padEnd(10) +
      'bfsP95'.padEnd(10) +
      'sm.json',
  );
  for (const r of results) {
    console.log(
      String(r.scale.capabilities).padEnd(8) +
        String(r.graph.nodes).padEnd(8) +
        String(r.graph.edges).padEnd(8) +
        (r.timings.parseMs.toFixed(1) + 'ms').padEnd(10) +
        (r.timings.buildGraphMs.toFixed(1) + 'ms').padEnd(10) +
        (r.timings.buildSystemMapMs.toFixed(1) + 'ms').padEnd(10) +
        (r.timings.bfsP50Ms.toFixed(2) + 'ms').padEnd(10) +
        (r.timings.bfsP95Ms.toFixed(2) + 'ms').padEnd(10) +
        `${(r.artifacts.systemMapBytes / 1024).toFixed(1)}KB`,
    );
  }
  console.log(`\nWritten: ${outFile}`);
}
