/**
 * @module cli/commands/stats
 *
 * Quantifies the "developer tax" of running SysMARA on a project:
 * how much YAML the developer writes versus how much TypeScript the
 * compiler produces, plus graph compile and I(v) traversal latencies.
 * All numbers are measured, not estimated.
 *
 * Usage:
 *   sysmara stats           — render a table
 *   sysmara stats --json    — emit a machine-readable JSON record
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseSpecDirectory } from '../../spec/index.js';
import { buildSystemGraph } from '../../graph/builder.js';
import { analyzeImpact } from '../../impact/index.js';
import type { SysmaraConfig } from '../../types/index.js';
import { header, section } from '../format.js';

interface DirStats {
  files: number;
  bytes: number;
  lines: number;
  /** Lines with non-whitespace, non-comment content. */
  codeLines: number;
}

function isCommentLine(line: string, ext: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) return true;
  if (ext === '.yaml' || ext === '.yml') {
    return trimmed.startsWith('#');
  }
  if (ext === '.ts' || ext === '.js' || ext === '.mjs') {
    return (
      trimmed.startsWith('//') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('*/')
    );
  }
  return false;
}

function walkDir(root: string, predicate: (file: string) => boolean): string[] {
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && predicate(full)) out.push(full);
    }
  }
  return out;
}

function measureDir(root: string, extensions: string[]): DirStats {
  const files = walkDir(root, (f) => extensions.includes(path.extname(f)));
  let bytes = 0;
  let lines = 0;
  let codeLines = 0;
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const ext = path.extname(f);
    bytes += Buffer.byteLength(content, 'utf8');
    const fileLines = content.split('\n');
    lines += fileLines.length;
    for (const line of fileLines) {
      if (!isCommentLine(line, ext)) codeLines += 1;
    }
  }
  return { files: files.length, bytes, lines, codeLines };
}

interface StatsReport {
  project: { name: string; version: string };
  graph: {
    nodes: number;
    edges: number;
    buildMs: number;
    perCapabilityBfsMs: Array<{ capability: string; impactSize: number; bfsMs: number }>;
    meanBfsMs: number;
    medianBfsMs: number;
  };
  spec: DirStats;
  generated: DirStats;
  app: DirStats;
  ratio: {
    /** spec.codeLines / generated.codeLines */
    specToGenerated: number;
    /** spec.codeLines / (generated.codeLines + app.codeLines) */
    specToTotal: number;
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  return sorted[mid]!;
}

export async function commandStats(
  cwd: string,
  config: SysmaraConfig,
  jsonMode: boolean,
): Promise<void> {
  const specDir = path.resolve(cwd, config.specDir);
  const generatedDir = path.resolve(cwd, config.generatedDir);
  const appDir = path.resolve(cwd, config.appDir);

  const t0 = performance.now();
  const parsed = await parseSpecDirectory(specDir);
  if (!parsed.specs) {
    throw new Error('Failed to parse specs; cannot compute stats.');
  }
  const graph = buildSystemGraph(parsed.specs);
  const buildMs = performance.now() - t0;

  // Measure BFS for I(v) on each capability node.
  const capabilityNodes = graph.nodes.filter((n) => n.type === 'capability');
  const perCap: StatsReport['graph']['perCapabilityBfsMs'] = [];
  for (const cap of capabilityNodes) {
    const tA = performance.now();
    const impact = analyzeImpact(graph, cap.id);
    const tB = performance.now();
    perCap.push({
      capability: cap.name,
      impactSize: impact
        ? impact.affectedCapabilities.length +
          impact.affectedFlows.length +
          impact.affectedInvariants.length +
          impact.affectedModules.length +
          impact.affectedPolicies.length +
          impact.affectedRoutes.length
        : 0,
      bfsMs: tB - tA,
    });
  }
  const bfsMsList = perCap.map((p) => p.bfsMs);
  const meanBfs = bfsMsList.length > 0 ? bfsMsList.reduce((a, b) => a + b, 0) / bfsMsList.length : 0;

  const specStats = measureDir(specDir, ['.yaml', '.yml']);
  const generatedStats = measureDir(generatedDir, ['.ts']);
  const appStats = measureDir(appDir, ['.ts']);

  const totalGenerated = generatedStats.codeLines + appStats.codeLines;
  const report: StatsReport = {
    project: { name: config.name, version: config.version },
    graph: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      buildMs,
      perCapabilityBfsMs: perCap,
      meanBfsMs: meanBfs,
      medianBfsMs: median(bfsMsList),
    },
    spec: specStats,
    generated: generatedStats,
    app: appStats,
    ratio: {
      specToGenerated:
        generatedStats.codeLines > 0 ? specStats.codeLines / generatedStats.codeLines : 0,
      specToTotal: totalGenerated > 0 ? specStats.codeLines / totalGenerated : 0,
    },
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(header(`SysMARA stats — ${report.project.name} v${report.project.version}`));
  console.log('');
  console.log(section('Graph'));
  console.log(`  Nodes:           ${report.graph.nodes}`);
  console.log(`  Edges:           ${report.graph.edges}`);
  console.log(`  Build time:      ${report.graph.buildMs.toFixed(1)} ms`);
  console.log(`  Mean BFS I(v):   ${report.graph.meanBfsMs.toFixed(3)} ms (median ${report.graph.medianBfsMs.toFixed(3)} ms)`);
  console.log(section('Specification (YAML)'));
  console.log(`  Files:           ${report.spec.files}`);
  console.log(`  Lines:           ${report.spec.lines} (${report.spec.codeLines} non-comment)`);
  console.log(`  Bytes:           ${report.spec.bytes}`);
  console.log(section('Generated (TypeScript)'));
  console.log(`  Files:           ${report.generated.files}`);
  console.log(`  Lines:           ${report.generated.lines} (${report.generated.codeLines} non-comment)`);
  console.log(section('Scaffold (app/, TypeScript)'));
  console.log(`  Files:           ${report.app.files}`);
  console.log(`  Lines:           ${report.app.lines} (${report.app.codeLines} non-comment)`);
  console.log(section('Developer-tax ratio'));
  console.log(`  spec / generated:    ${(report.ratio.specToGenerated * 100).toFixed(1)}%`);
  console.log(`  spec / (generated + app):  ${(report.ratio.specToTotal * 100).toFixed(1)}%`);
}
