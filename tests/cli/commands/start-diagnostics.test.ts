/**
 * `sysmara start` refuses to serve specs whose diagnostics report errors
 * (e.g. AX701 route collisions), but starts with warnings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandStart, HEADER_ACTOR_WARNING } from '../../../src/cli/commands/start.js';
import { SysmaraServer } from '../../../src/runtime/server.js';
import type { CapabilitySpec, SysmaraConfig } from '../../../src/types/index.js';

function cap(name: string): CapabilitySpec {
  return { name, description: name, module: 'content', entities: ['post'], input: [], output: [], policies: [], invariants: [] };
}

const config: SysmaraConfig = {
  name: 'start-diagnostics',
  version: '0.0.0',
  specDir: 'system',
  appDir: 'app',
  frameworkDir: '.framework',
  generatedDir: 'app/generated',
  port: 0,
  host: '127.0.0.1',
  logLevel: 'error',
  database: { adapter: 'sysmara-orm', provider: 'sqlite', connectionString: 'sqlite://:memory:' },
};

let dir: string;
let logs: string[];
let errors: string[];

async function writeSpecs(capabilities: CapabilitySpec[]): Promise<void> {
  await mkdir(join(dir, 'system'), { recursive: true });
  const entities = [{ name: 'post', description: 'p', module: 'content', fields: [{ name: 'id', type: 'string', required: true }] }];
  await writeFile(join(dir, 'system', 'entities.yaml'), JSON.stringify(entities));
  await writeFile(join(dir, 'system', 'capabilities.yaml'), JSON.stringify(capabilities));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  logs = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${String(code)})`);
  }) as typeof process.exit);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('sysmara start and diagnostics', () => {
  it('refuses to start when diagnostics report errors, printing them, and exits 1', async () => {
    await writeSpecs([cap('get_post'), cap('find_post')]);
    const listen = vi.spyOn(SysmaraServer.prototype, 'start');
    await expect(commandStart(dir, config)).rejects.toThrow('process.exit(1)');
    expect(listen).not.toHaveBeenCalled();
    expect(errors.join('\n')).toContain('Refusing to start');
    expect(logs.join('\n')).toContain('[ERROR]');
    expect(logs.join('\n')).toContain('GET /posts/:id');
  });

  it('starts when diagnostics report only warnings (e.g. AX703)', async () => {
    await writeSpecs([cap('get_post'), cap('reset_post')]);
    const listen = vi.spyOn(SysmaraServer.prototype, 'start').mockResolvedValue(undefined);
    const server = await commandStart(dir, config);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(logs.join('\n')).toContain('AX703');
    await server.stop();
  });

  it('warns once that actor identity comes from client-supplied headers', async () => {
    await writeSpecs([cap('get_post')]);
    vi.spyOn(SysmaraServer.prototype, 'start').mockResolvedValue(undefined);
    const server = await commandStart(dir, config);
    const lines = logs.filter((l) => l.includes(HEADER_ACTOR_WARNING));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('X-Actor-Id / X-Actor-Roles');
    expect(lines[0]).toMatch(/development or behind an authenticating proxy/);
    await server.stop();
  });
});
