/**
 * Shared helpers for CLI handler tests: a throw-away project created by
 * `commandInit`, console capture, and a `process.exit` stub.
 */
import { vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { commandInit } from '../../../src/cli/commands/init.js';
import { resolveConfig } from '../../../src/runtime/config.js';
import type { SysmaraConfig } from '../../../src/types/index.js';

/** Thrown by the stubbed `process.exit` so the handler stops where it would exit. */
export class ExitCalled extends Error {
  constructor(public readonly code: number | undefined) {
    super(`process.exit(${String(code)})`);
  }
}

export interface TestProject {
  dir: string;
  config: SysmaraConfig;
  /** Every console.log call joined into one string. */
  stdout(): string;
  /** Parses everything logged since the last `clearOutput()` as one JSON document. */
  json<T = Record<string, unknown>>(): T;
  clearOutput(): void;
  writeSpec(file: string, content: string): Promise<void>;
  cleanup(): Promise<void>;
}

/** Creates a fresh `sysmara init` project in a temp dir with console and exit stubbed. */
export async function createTestProject(): Promise<TestProject> {
  const dir = await mkdtemp(join(tmpdir(), 'sysmara-cli-'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new ExitCalled(code);
  }) as typeof process.exit);
  // The CLI modules use `import * as process from 'node:process'`; push the stub
  // into that ESM namespace as well.
  syncBuiltinESMExports();

  await commandInit(dir, { db: 'sqlite', orm: 'sysmara-orm' });
  log.mockClear();
  const config = resolveConfig(join(dir, 'sysmara.config.yaml'));

  const stdout = (): string => log.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
  return {
    dir,
    config,
    stdout,
    json: <T>() => JSON.parse(stdout()) as T,
    clearOutput: () => log.mockClear(),
    writeSpec: (file, content) => writeFile(join(dir, 'system', file), content, 'utf-8'),
    cleanup: async () => {
      vi.restoreAllMocks();
      syncBuiltinESMExports();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
