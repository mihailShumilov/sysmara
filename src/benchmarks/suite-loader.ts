/**
 * @module benchmarks/suite-loader
 *
 * Loads a benchmark suite from disk. A suite lives at
 * `core/benchmarks/suites/<suite-id>/` with the layout:
 *
 *   manifest.yaml           — suite metadata + ordered task references
 *   spec/                   — SysMARA YAML spec for the domain
 *   tasks/                  — one YAML file per task
 *   reference-scaffold/     — pre-generated SysMARA scaffold (Condition C)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { BenchmarkSuite, BenchmarkTask } from './types.js';

interface ManifestFile {
  id: string;
  title: string;
  description: string;
  specDir: string;
  tasks: string[]; // ordered list of task file names (relative to tasks/)
}

interface TaskFile extends Omit<BenchmarkTask, 'checkpoints'> {
  checkpoints: BenchmarkTask['checkpoints'];
}

function readYaml<T>(file: string): T {
  const raw = fs.readFileSync(file, 'utf8');
  return parseYaml(raw) as T;
}

export interface LoadedSuite {
  suite: BenchmarkSuite;
  /** Absolute path to the SysMARA spec directory for this domain. */
  specPath: string;
  /** Absolute path to the reference scaffold directory (Condition C). */
  scaffoldPath: string;
  /** Absolute path to the suite root. */
  rootPath: string;
}

export function loadSuite(suitesDir: string, suiteId: string): LoadedSuite {
  const rootPath = path.join(suitesDir, suiteId);
  const manifestPath = path.join(rootPath, 'manifest.yaml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Suite manifest not found: ${manifestPath}`);
  }
  const manifest = readYaml<ManifestFile>(manifestPath);
  const tasks: BenchmarkTask[] = [];
  for (const taskFile of manifest.tasks) {
    const taskPath = path.join(rootPath, 'tasks', taskFile);
    if (!fs.existsSync(taskPath)) {
      throw new Error(`Task file not found: ${taskPath}`);
    }
    const t = readYaml<TaskFile>(taskPath);
    tasks.push(t);
  }
  const specPath = path.resolve(rootPath, manifest.specDir);
  // Scaffold lives in `app/` (what `sysmara build` emits). A suite may
  // optionally override this by placing files under `reference-scaffold/`.
  const overridePath = path.join(rootPath, 'reference-scaffold');
  const appPath = path.join(rootPath, 'app');
  const scaffoldPath = fs.existsSync(overridePath) && fs.readdirSync(overridePath).length > 0
    ? overridePath
    : appPath;
  return {
    suite: {
      id: manifest.id,
      title: manifest.title,
      description: manifest.description,
      specDir: manifest.specDir,
      tasks,
    },
    specPath,
    scaffoldPath,
    rootPath,
  };
}

export function listSuites(suitesDir: string): string[] {
  if (!fs.existsSync(suitesDir)) return [];
  return fs
    .readdirSync(suitesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
}
