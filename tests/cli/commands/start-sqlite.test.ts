/**
 * End-to-end: a fresh `sysmara init --db sqlite` project starts without any
 * manual setup (the SQLite data directory is created on demand).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { commandStart } from '../../../src/cli/commands/start.js';
import type { SysmaraServer } from '../../../src/runtime/server.js';
import { createTestProject, type TestProject } from './test-project.js';

let project: TestProject | undefined;
let server: SysmaraServer | undefined;

afterEach(async () => {
  await server?.stop();
  server = undefined;
  await project?.cleanup();
  project = undefined;
});

describe('sysmara start on a fresh sqlite project', () => {
  it('creates ./data, opens the database and serves GET /health', async () => {
    project = await createTestProject();
    expect(project.config.database?.connectionString).toBe('file:./data/dev.db');
    server = await commandStart(project.dir, { ...project.config, port: 0, host: '127.0.0.1', logLevel: 'error' });
    const addr = server.getAddress();
    if (!addr) throw new Error('server not listening');

    const res = await fetch(`http://127.0.0.1:${addr.port}/health`);
    expect(res.status).toBe(200);
    // Relative paths resolve against the project root, not the process cwd.
    expect((await stat(join(project.dir, 'data', 'dev.db'))).isFile()).toBe(true);
  });

  it('create_user without the optional role input stores the role default (no NOT NULL 500)', async () => {
    project = await createTestProject();
    server = await commandStart(project.dir, { ...project.config, port: 0, host: '127.0.0.1', logLevel: 'error' });
    const addr = server.getAddress();
    if (!addr) throw new Error('server not listening');

    const res = await fetch(`http://127.0.0.1:${addr.port}/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-actor-id': 'a1', 'x-actor-roles': 'admin' },
      body: JSON.stringify({ email: 'ada@example.com', name: 'Ada' }),
    });
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ email: 'ada@example.com', name: 'Ada', role: 'user' });
  });
});
