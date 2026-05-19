/**
 * @module cli/commands/generate
 *
 * `sysmara generate <target> [--out-dir <path>] [--overwrite]`
 *
 * Cross-language code generation. Currently supports:
 *   - python   FastAPI + Pydantic scaffold (parallel to the default TypeScript scaffold)
 *   - tla      TLA+ specification stub from flows
 */

import * as path from 'node:path';
import * as fs from 'node:fs';
import { parseSpecDirectory } from '../../spec/index.js';
import { generatePython } from '../../generators/python/index.js';
import { generateTlaForFlows } from '../../generators/tla/index.js';
import type { SysmaraConfig } from '../../types/index.js';
import { error } from '../format.js';

export async function commandGenerate(
  cwd: string,
  target: string,
  config: SysmaraConfig,
  flags: Record<string, string>,
): Promise<void> {
  const specDir = path.resolve(cwd, config.specDir);
  const result = await parseSpecDirectory(specDir);
  if (!result.specs) {
    console.error(error('Failed to parse specs.'));
    process.exit(1);
  }
  const overwrite = flags.overwrite === 'true';

  if (target === 'python') {
    const outDir = flags['out-dir'] ?? path.join(cwd, 'app-python');
    const out = generatePython(result.specs, { outDir, overwrite });
    console.log(`Python scaffold written to ${outDir}`);
    console.log(`  files written: ${out.written.length}`);
    if (out.skipped.length > 0) {
      console.log(`  skipped (already exist, use --overwrite): ${out.skipped.length}`);
    }
    return;
  }

  if (target === 'tla') {
    const outDir = flags['out-dir'] ?? path.join(cwd, 'formal');
    fs.mkdirSync(outDir, { recursive: true });
    const written: string[] = [];
    for (const flow of result.specs.flows) {
      const file = path.join(outDir, `${flow.name}.tla`);
      if (fs.existsSync(file) && !overwrite) {
        continue;
      }
      fs.writeFileSync(file, generateTlaForFlows(flow, result.specs), 'utf8');
      written.push(path.relative(cwd, file));
    }
    console.log(`TLA+ stubs written: ${written.length}`);
    for (const w of written) console.log(`  ${w}`);
    return;
  }

  console.error(error(`Unknown generate target "${target}". Use one of: python, tla`));
  process.exit(1);
}
