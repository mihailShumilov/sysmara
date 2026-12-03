/**
 * Build-time layers (model, diagnostics, scaffold, generators, compiler) never
 * import the request-time runtime; eslint enforces the same rule
 * (no-restricted-imports in eslint.config.js).
 */
import { describe, it, expect } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '../../src');
const BUILD_TIME_LAYERS = ['model', 'diagnostics', 'scaffold', 'generators', 'compiler'];

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile() && e.name.endsWith('.ts')).map((e) => join(e.parentPath, e.name));
}

describe('layering', () => {
  it.each(BUILD_TIME_LAYERS)('src/%s imports nothing from src/runtime', async (layer) => {
    const offenders: string[] = [];
    for (const file of await sourceFiles(join(SRC, layer))) {
      const source = await readFile(file, 'utf-8');
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1] ?? '';
        if (/(^|\/)runtime(\/|$)/.test(specifier)) offenders.push(`${relative(SRC, file)} → ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the runtime still exposes the planners that moved to src/model', async () => {
    const runtime = await import('../../src/runtime/index.js');
    const model = await import('../../src/model/index.js');
    for (const name of ['capabilityWritePlan', 'associationWritePlan', 'listQueryPlan', 'outputProjection', 'createDefaults', 'requiredInputNames', 'defaultForField', 'policiesForCapability', 'targetsExistingRecord', 'conditionResourcePaths'] as const) {
      expect(runtime[name], name).toBe(model[name]);
    }
  });
});
