/**
 * @module cli/commands/graph
 * CLI command that generates the system dependency graph (`system-graph.json`)
 * and the system map (`system-map.json`) from parsed specs, writing both to
 * the framework output directory.
 */

import * as path from 'node:path';
import { buildSystemGraph, buildSystemMap } from '../../graph/index.js';
import type { SysmaraConfig } from '../../types/index.js';
import { header, success, info } from '../format.js';
import { ensureDir, writeTextFile, parseSpecsEchoingDiagnostics, printJson } from '../shared.js';

/**
 * Parses specs and generates two graph files:
 * - `system-graph.json` — A node/edge dependency graph of all specs.
 * - `system-map.json` — A module-centric summary with capabilities.
 *
 * Both files are written to `frameworkDir`.
 *
 * @param cwd - Current working directory (project root).
 * @param config - Resolved SysMARA project configuration.
 * @param jsonMode - When `true`, outputs a structured JSON summary instead of human-friendly text.
 * @throws Exits the process with code 1 if spec parsing fails.
 */
export async function commandGraph(cwd: string, config: SysmaraConfig, jsonMode: boolean): Promise<void> {
  const frameworkDir = path.resolve(cwd, config.frameworkDir);

  if (!jsonMode) console.log(header('System Graph'));

  const specs = await parseSpecsEchoingDiagnostics(cwd, config, jsonMode);
  const graph = buildSystemGraph(specs);
  const map = buildSystemMap(specs);

  await ensureDir(frameworkDir);

  await writeTextFile(
    path.join(frameworkDir, 'system-graph.json'),
    JSON.stringify(graph, null, 2),
  );

  await writeTextFile(
    path.join(frameworkDir, 'system-map.json'),
    JSON.stringify(map, null, 2),
  );

  if (jsonMode) {
    printJson({
      success: true,
      graph: {
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        file: path.join(config.frameworkDir, 'system-graph.json'),
      },
      map: {
        modules: map.modules.length,
        capabilities: map.capabilities.length,
        file: path.join(config.frameworkDir, 'system-map.json'),
      },
    });
  } else {
    console.log('');
    console.log(info(`system-graph.json — ${graph.nodes.length} nodes, ${graph.edges.length} edges`));
    console.log(info(`system-map.json — ${map.modules.length} modules, ${map.capabilities.length} capabilities`));
    console.log('');
    console.log(success(`Files written to ${config.frameworkDir}/`));
  }
}
