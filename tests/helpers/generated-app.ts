/**
 * Materializes an implement-mode generated app (scaffolded editable files +
 * compiled generated zone + server.ts) on disk, with `@sysmara/core` pointing
 * at this repo's source so vitest can import the generated TypeScript.
 *
 * Shared by the suites that run generated code: the start-vs-generated parity
 * harness, the scaffolded-handler runtime tests and the spec-edit end-to-end test.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import { generateServerEntry } from '../../src/generators/server-entry.js';
import type { CapabilityHandlerModule } from '../../src/runtime/auto-handlers.js';
import type { SysmaraORM } from '../../src/database/adapters/sysmara-orm/orm.js';
import type { SystemSpecs } from '../../src/types/index.js';

export const CORE_ENTRY = resolve(import.meta.dirname, '../../src/index.ts');

/** Rewrites the package import of generated code to this repo's source entry. */
export function pointAtCoreSource(content: string): string {
  return content.replaceAll("'@sysmara/core'", `'${CORE_ENTRY}'`);
}

async function put(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, pointAtCoreSource(content), 'utf-8');
}

/**
 * Writes the whole app for `specs` under `<projectDir>/app`.
 *
 * @param projectDir - Project root.
 * @param specs - The specs.
 * @param options - `implement` (default true); `generatedOnly` rewrites just the
 *   generated zone, as `sysmara build` does for an existing app.
 * @returns The app directory.
 */
export async function writeGeneratedApp(
  projectDir: string,
  specs: SystemSpecs,
  options: { implement?: boolean; generatedOnly?: boolean } = {},
): Promise<string> {
  const appDir = join(projectDir, 'app');
  for (const file of compileCapabilities(specs).files) {
    await put(join(appDir, 'generated', file.path), file.content);
  }
  if (options.generatedOnly) return appDir;
  for (const file of scaffoldSpecs(specs, { implement: options.implement ?? true }).files) {
    await put(join(appDir, file.path), file.content);
  }
  await put(join(appDir, 'server.ts'), generateServerEntry(specs).content);
  return appDir;
}

/**
 * Imports the generated handler registry (`app/generated/handlers-index.ts`)
 * and injects `orm` into every handler module, as `registerCapabilities` does.
 *
 * @param appDir - The app directory written by {@link writeGeneratedApp}.
 * @param orm - The ORM the handlers use.
 * @returns Handler modules by capability name.
 */
export async function loadGeneratedHandlers(
  appDir: string,
  orm: SysmaraORM,
): Promise<Readonly<Record<string, CapabilityHandlerModule>>> {
  const registry = (await import(join(appDir, 'generated', 'handlers-index.ts'))) as {
    handlers: Readonly<Record<string, CapabilityHandlerModule>>;
  };
  for (const handlerModule of Object.values(registry.handlers)) handlerModule.setOrm?.(orm);
  return registry.handlers;
}
