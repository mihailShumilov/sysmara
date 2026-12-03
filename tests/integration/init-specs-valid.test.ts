import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandInit } from '../../src/cli/commands/init.js';
import type { InitOptions } from '../../src/cli/commands/init.js';
import { parseSpecDirectory } from '../../src/spec/index.js';

describe('specs written by sysmara init', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-init-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it.each<InitOptions>([
    { db: 'postgresql', orm: 'sysmara-orm' },
    { db: 'sqlite', orm: 'sysmara-orm' },
    { db: 'mysql', orm: 'prisma' },
  ])('parse without any diagnostics for %o', async (options) => {
    await commandInit(dir, options);
    const result = await parseSpecDirectory(join(dir, 'system'));
    expect(result.diagnostics).toEqual([]);
    expect(result.specs?.capabilities.map((c) => c.name)).toEqual(['create_user', 'get_user']);
  });
});
