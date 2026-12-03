/**
 * @module cli/commands/compile
 * CLI command that compiles capability specifications into generated TypeScript
 * source files and a manifest, writing them to the configured output directories.
 */

import * as path from 'node:path';
import { compileCapabilities } from '../../compiler/index.js';
import type { SysmaraConfig } from '../../types/index.js';
import { header, success, info } from '../format.js';
import { ensureDir, writeTextFile, parseSpecsEchoingDiagnostics, printJson, printDiagnosticLines } from '../shared.js';
import { writeFilesBatched } from '../fs-batch.js';

/**
 * Parses all specs and runs the capability compiler, writing generated TypeScript
 * files to `generatedDir` and a manifest to `frameworkDir`.
 *
 * @param cwd - Current working directory (project root).
 * @param config - Resolved SysMARA project configuration.
 * @param jsonMode - When `true`, outputs machine-readable JSON instead of human-friendly text.
 * @throws Exits the process with code 1 if spec parsing fails.
 */
export async function commandCompile(cwd: string, config: SysmaraConfig, jsonMode: boolean): Promise<void> {
  const generatedDir = path.resolve(cwd, config.generatedDir);
  const frameworkDir = path.resolve(cwd, config.frameworkDir);

  if (!jsonMode) console.log(header('Capability Compiler'));

  const specs = await parseSpecsEchoingDiagnostics(cwd, config, jsonMode);
  const compiled = compileCapabilities(specs);

  await ensureDir(generatedDir);
  await writeFilesBatched(
    compiled.files.map((file) => ({ path: path.join(generatedDir, file.path), content: file.content })),
  );

  await ensureDir(frameworkDir);
  await writeTextFile(
    path.join(frameworkDir, 'generated-manifest.json'),
    JSON.stringify(compiled.manifest, null, 2),
  );

  if (jsonMode) {
    printJson({
      success: true,
      files: compiled.files.map((f) => f.path),
      diagnostics: compiled.diagnostics,
      manifest: compiled.manifest,
    });
  } else {
    console.log('');
    console.log(info(`Generated ${compiled.files.length} file(s):`));
    for (const file of compiled.files) {
      console.log(`    ${file.path}`);
    }

    if (compiled.diagnostics.length > 0) {
      console.log('');
      printDiagnosticLines(compiled.diagnostics);
    }

    console.log('');
    console.log(success(`Files written to ${config.generatedDir}/`));
  }
}
