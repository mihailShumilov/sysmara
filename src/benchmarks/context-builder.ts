/**
 * @module benchmarks/context-builder
 *
 * Builds the per-condition prompt context fed to the model.
 *
 * PROMPT_ONLY:
 *   System: minimal "you are a backend developer" instructions.
 *   User:   task prompt + plain-English description of the domain (extracted
 *           from the spec README and a flattened text rendering of all
 *           constraints).
 *
 * GRAPH_ONLY:
 *   System: same as above plus instruction "you have access to the
 *           authoritative AI System Graph below; use it as the source of
 *           truth for module boundaries, invariants, and policies."
 *   User:   task prompt + the serialised system-map.json content
 *           (machine-readable JSON, exactly as the SysMARA CLI emits it).
 *
 * GRAPH_AND_SCAFFOLD:
 *   System: same as GRAPH_ONLY plus instruction "a reference scaffold has
 *           been generated for you; fill in validator bodies."
 *   User:   task prompt + system-map.json + the per-capability scaffold
 *           files (capability stub, invariant stubs, policy stubs).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BenchmarkTask, Condition } from './types.js';

const SYSTEM_BASE = [
  'You are an experienced backend developer working in TypeScript and Express.',
  'You write production-quality code that enforces every stated business rule.',
  'Output a single fenced code block containing the complete implementation file.',
  'Do not include explanatory prose outside the fence. Do not output multiple files.',
].join(' ');

const SYSTEM_GRAPH_SUFFIX = [
  'You also have access to the authoritative AI System Graph (system-map.json).',
  'Treat it as the source of truth for module boundaries, invariants, and policies.',
  'Every invariant and policy reachable from the target capability MUST be enforced.',
].join(' ');

const SYSTEM_SCAFFOLD_SUFFIX = [
  'A reference SysMARA scaffold has been generated for you and is shown below.',
  'Preserve every import and every enforcement call site already present in the scaffold.',
  'Your job is to (a) fill in any validator/policy bodies and (b) implement the capability logic.',
].join(' ');

/** Render a plain-English description of the domain from its spec files. */
export function renderPromptOnlyDomainContext(specDir: string): string {
  const lines: string[] = [];
  for (const file of [
    'modules.yaml',
    'entities.yaml',
    'capabilities.yaml',
    'invariants.yaml',
    'policies.yaml',
  ]) {
    const p = path.join(specDir, file);
    if (fs.existsSync(p)) {
      lines.push(`\n### ${file}\n`);
      lines.push(fs.readFileSync(p, 'utf8'));
    }
  }
  return lines.join('\n');
}

/** Returns the system-map.json content for graph-based conditions. */
export function readSystemMap(generatedDir: string): string {
  const p = path.join(generatedDir, 'system-map.json');
  if (!fs.existsSync(p)) {
    throw new Error(
      `system-map.json not found at ${p}. Run \`sysmara build\` in the suite spec first.`,
    );
  }
  return fs.readFileSync(p, 'utf8');
}

/**
 * Concatenate the per-capability scaffold files into a single context blob.
 * We include the capability stub, every invariant stub, and every policy
 * stub referenced by the capability via simple filename matching:
 * scaffold/capabilities/<name>.ts, scaffold/invariants/*.ts, etc.
 */
export function renderScaffoldContext(
  scaffoldDir: string,
  targetCapability: string,
): string {
  if (!fs.existsSync(scaffoldDir)) {
    throw new Error(`Reference scaffold directory not found: ${scaffoldDir}`);
  }
  const sections: string[] = [];
  const include = (label: string, file: string) => {
    if (fs.existsSync(file)) {
      sections.push(`// ===== ${label}: ${path.relative(scaffoldDir, file)} =====`);
      sections.push(fs.readFileSync(file, 'utf8'));
    }
  };
  const capFile = path.join(scaffoldDir, 'capabilities', `${targetCapability}.ts`);
  include('capability', capFile);

  const dirs = ['invariants', 'policies'];
  for (const d of dirs) {
    const full = path.join(scaffoldDir, d);
    if (!fs.existsSync(full)) continue;
    // Sorted so the prompt is byte-identical across filesystems
    // (readdir order is filesystem-dependent).
    for (const f of fs.readdirSync(full).sort()) {
      if (f.endsWith('.ts')) include(d, path.join(full, f));
    }
  }
  return sections.join('\n\n');
}

export interface BuiltContext {
  system: string;
  user: string;
}

export function buildContext(args: {
  condition: Condition;
  task: BenchmarkTask;
  specDir: string;
  generatedDir: string;
  scaffoldDir: string;
}): BuiltContext {
  const { condition, task, specDir, generatedDir, scaffoldDir } = args;
  let system = SYSTEM_BASE;
  const userParts: string[] = [];
  userParts.push(`# Task ${task.id}: ${task.title}`);
  userParts.push('');
  userParts.push(task.prompt);
  userParts.push('');

  switch (condition) {
    case 'PROMPT_ONLY':
      userParts.push('## Domain description (plain text)');
      userParts.push(renderPromptOnlyDomainContext(specDir));
      break;
    case 'GRAPH_ONLY':
      system = `${system} ${SYSTEM_GRAPH_SUFFIX}`;
      userParts.push('## AI System Graph (system-map.json)');
      userParts.push('```json');
      userParts.push(readSystemMap(generatedDir));
      userParts.push('```');
      break;
    case 'GRAPH_AND_SCAFFOLD':
      system = `${system} ${SYSTEM_GRAPH_SUFFIX} ${SYSTEM_SCAFFOLD_SUFFIX}`;
      userParts.push('## AI System Graph (system-map.json)');
      userParts.push('```json');
      userParts.push(readSystemMap(generatedDir));
      userParts.push('```');
      userParts.push('');
      userParts.push('## Reference SysMARA scaffold');
      userParts.push('```typescript');
      userParts.push(renderScaffoldContext(scaffoldDir, task.targetCapability));
      userParts.push('```');
      break;
  }
  return { system, user: userParts.join('\n') };
}
