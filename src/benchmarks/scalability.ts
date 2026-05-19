/**
 * @module benchmarks/scalability
 *
 * Generates synthetic SysMARA specs of configurable size and measures:
 *
 *   - parse time (YAML → SystemSpecs)
 *   - graph build time (SystemSpecs → SystemGraph)
 *   - per-capability I(v) BFS latency
 *   - system-map.json size on disk
 *
 * The synthetic generator produces a deterministic spec given (size, seed):
 *  - `size` controls the number of capability nodes
 *  - the ratio of entities, modules, invariants, policies is held constant
 *  - cross-module edges are introduced at a fixed density to simulate real
 *    enterprise wiring
 *
 * Output: JSON record suitable for the /docs/reference/performance page.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseSpecDirectory } from '../spec/index.js';
import { buildSystemGraph } from '../graph/builder.js';
import { buildSystemMap } from '../graph/system-map.js';
import { analyzeImpact } from '../impact/index.js';
import type { SystemGraph } from '../types/index.js';

export interface ScalabilityResult {
  scale: { capabilities: number; entities: number; modules: number; invariants: number };
  graph: { nodes: number; edges: number };
  timings: {
    parseMs: number;
    buildGraphMs: number;
    buildSystemMapMs: number;
    bfsP50Ms: number;
    bfsP95Ms: number;
    bfsMaxMs: number;
    bfsSamples: number;
  };
  artifacts: {
    systemMapBytes: number;
  };
}

interface SyntheticParams {
  capabilities: number;
  /** Module count = ceil(capabilities / 5). */
  modulesPerEntity?: number;
  /** Invariants per entity. */
  invariantsPerEntity?: number;
}

/**
 * Generate a synthetic spec directory under `targetDir`. The shape is
 * deterministic for a given `params.capabilities`.
 *
 * Module count: ceil(capabilities / 5)
 * Entity count: same as modules
 * Invariants:   2 per entity
 * Policies:     1 per 4 capabilities
 * Cross-module dependencies: each module depends on the previous one (linear chain)
 */
export function generateSyntheticSpec(targetDir: string, params: SyntheticParams): SyntheticParams {
  fs.mkdirSync(targetDir, { recursive: true });
  const caps = params.capabilities;
  const moduleCount = Math.max(1, Math.ceil(caps / 5));
  const entityCount = moduleCount;
  const invariantsPerEntity = params.invariantsPerEntity ?? 2;

  // modules.yaml — each module allows the previous one as a dependency.
  const moduleLines: string[] = ['modules:'];
  for (let i = 0; i < moduleCount; i++) {
    const name = `mod_${i}`;
    const ents = [`ent_${i}`];
    const caps0 = Array.from({ length: 5 }, (_, j) => `cap_${i}_${j}`).filter(
      (_, j) => i * 5 + j < caps,
    );
    const allowed = i > 0 ? [`mod_${i - 1}`] : [];
    moduleLines.push(`  - name: ${name}`);
    moduleLines.push(`    description: Synthetic module ${i}`);
    moduleLines.push(`    entities: [${ents.join(', ')}]`);
    moduleLines.push(`    capabilities: [${caps0.join(', ')}]`);
    moduleLines.push(`    allowedDependencies: [${allowed.join(', ')}]`);
    moduleLines.push(`    forbiddenDependencies: []`);
  }
  fs.writeFileSync(path.join(targetDir, 'modules.yaml'), moduleLines.join('\n') + '\n');

  // entities.yaml
  const entityLines: string[] = ['entities:'];
  for (let i = 0; i < entityCount; i++) {
    const invs = Array.from({ length: invariantsPerEntity }, (_, k) => `inv_${i}_${k}`);
    entityLines.push(`  - name: ent_${i}`);
    entityLines.push(`    description: Synthetic entity ${i}`);
    entityLines.push(`    module: mod_${i}`);
    entityLines.push(`    fields:`);
    entityLines.push(`      - name: id`);
    entityLines.push(`        type: string`);
    entityLines.push(`        required: true`);
    entityLines.push(`      - name: value`);
    entityLines.push(`        type: number`);
    entityLines.push(`        required: true`);
    if (invs.length > 0) {
      entityLines.push(`    invariants: [${invs.join(', ')}]`);
    }
  }
  fs.writeFileSync(path.join(targetDir, 'entities.yaml'), entityLines.join('\n') + '\n');

  // invariants.yaml — one per (entity, k)
  const invariantLines: string[] = ['invariants:'];
  for (let i = 0; i < entityCount; i++) {
    for (let k = 0; k < invariantsPerEntity; k++) {
      invariantLines.push(`  - name: inv_${i}_${k}`);
      invariantLines.push(`    description: Synthetic invariant ${i}.${k}`);
      invariantLines.push(`    entity: ent_${i}`);
      invariantLines.push(`    rule: value must be positive`);
      invariantLines.push(`    severity: error`);
      invariantLines.push(`    enforcement: runtime`);
    }
  }
  fs.writeFileSync(path.join(targetDir, 'invariants.yaml'), invariantLines.join('\n') + '\n');

  // policies.yaml — 1 policy per 4 capabilities
  const policyCount = Math.max(1, Math.ceil(caps / 4));
  const policyLines: string[] = ['policies:'];
  for (let p = 0; p < policyCount; p++) {
    const govCaps = Array.from({ length: 4 }, (_, j) => `cap_${Math.floor((p * 4 + j) / 5)}_${(p * 4 + j) % 5}`)
      .filter((_, j) => p * 4 + j < caps);
    if (govCaps.length === 0) continue;
    policyLines.push(`  - name: pol_${p}`);
    policyLines.push(`    description: Synthetic policy ${p}`);
    policyLines.push(`    actor: synthetic_actor`);
    policyLines.push(`    capabilities: [${govCaps.join(', ')}]`);
    policyLines.push(`    conditions:`);
    policyLines.push(`      - field: actor.role`);
    policyLines.push(`        operator: eq`);
    policyLines.push(`        value: admin`);
    policyLines.push(`    effect: allow`);
  }
  fs.writeFileSync(path.join(targetDir, 'policies.yaml'), policyLines.join('\n') + '\n');

  // capabilities.yaml
  const capLines: string[] = ['capabilities:'];
  for (let i = 0; i < moduleCount; i++) {
    const localCaps = Array.from({ length: 5 }, (_, j) => ({ i, j })).filter((x) => x.i * 5 + x.j < caps);
    for (const { i: mi, j } of localCaps) {
      const idx = mi * 5 + j;
      const policy = `pol_${Math.floor(idx / 4)}`;
      const invs = Array.from({ length: invariantsPerEntity }, (_, k) => `inv_${mi}_${k}`);
      // Cross-module dependency: half the capabilities reference the previous module's entity too.
      const entRefs = mi > 0 && j % 2 === 0 ? [`ent_${mi}`, `ent_${mi - 1}`] : [`ent_${mi}`];
      capLines.push(`  - name: cap_${mi}_${j}`);
      capLines.push(`    description: Synthetic capability ${mi}.${j}`);
      capLines.push(`    module: mod_${mi}`);
      capLines.push(`    entities: [${entRefs.join(', ')}]`);
      capLines.push(`    input:`);
      capLines.push(`      - name: value`);
      capLines.push(`        type: number`);
      capLines.push(`        required: true`);
      capLines.push(`    output:`);
      capLines.push(`      - name: result`);
      capLines.push(`        type: number`);
      capLines.push(`        required: true`);
      capLines.push(`    policies: [${policy}]`);
      capLines.push(`    invariants: [${invs.join(', ')}]`);
    }
  }
  fs.writeFileSync(path.join(targetDir, 'capabilities.yaml'), capLines.join('\n') + '\n');

  fs.writeFileSync(path.join(targetDir, 'flows.yaml'), 'flows: []\n');
  fs.writeFileSync(path.join(targetDir, 'glossary.yaml'), 'glossary: []\n');
  fs.writeFileSync(path.join(targetDir, 'safe-edit-zones.yaml'), 'safeEditZones: []\n');

  return { capabilities: caps };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

/**
 * Run scalability measurement at a given capability count. The synthetic
 * spec is written into a temp directory; the directory persists so it
 * can be inspected if needed.
 */
export async function measureScalability(capabilities: number): Promise<ScalabilityResult> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `sysmara-scale-${capabilities}-`));
  generateSyntheticSpec(tmpRoot, { capabilities });

  const t0 = performance.now();
  const parsed = await parseSpecDirectory(tmpRoot);
  const parseMs = performance.now() - t0;
  if (!parsed.specs) {
    throw new Error(`Synthetic spec failed to parse at scale ${capabilities}`);
  }
  const t1 = performance.now();
  const graph: SystemGraph = buildSystemGraph(parsed.specs);
  const buildGraphMs = performance.now() - t1;

  const t2 = performance.now();
  const systemMap = buildSystemMap(parsed.specs);
  const buildSystemMapMs = performance.now() - t2;
  const systemMapBytes = Buffer.byteLength(JSON.stringify(systemMap), 'utf8');

  // Sample BFS latency across all capability nodes.
  const capNodes = graph.nodes.filter((n) => n.type === 'capability');
  const bfsMs: number[] = [];
  for (const cap of capNodes) {
    const a = performance.now();
    analyzeImpact(graph, cap.id);
    bfsMs.push(performance.now() - a);
  }

  return {
    scale: {
      capabilities,
      entities: parsed.specs.entities.length,
      modules: parsed.specs.modules.length,
      invariants: parsed.specs.invariants.length,
    },
    graph: { nodes: graph.nodes.length, edges: graph.edges.length },
    timings: {
      parseMs,
      buildGraphMs,
      buildSystemMapMs,
      bfsP50Ms: percentile(bfsMs, 50),
      bfsP95Ms: percentile(bfsMs, 95),
      bfsMaxMs: Math.max(...bfsMs, 0),
      bfsSamples: bfsMs.length,
    },
    artifacts: { systemMapBytes },
  };
}

/** Run the standard scalability sweep. */
export async function runScalabilitySweep(
  capabilityScales: number[],
): Promise<ScalabilityResult[]> {
  const out: ScalabilityResult[] = [];
  for (const c of capabilityScales) {
    out.push(await measureScalability(c));
  }
  return out;
}
