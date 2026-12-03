/**
 * `sysmara doctor` warns (AX505) about scaffolded editable files written for
 * an older layout: no Scaffolded-By stamp, or a stamp older than the layout.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { commandBuild } from '../../../src/cli/commands/build.js';
import { commandDoctor } from '../../../src/cli/commands/doctor.js';
import { createTestProject } from './test-project.js';
import type { TestProject } from './test-project.js';

type DoctorOut = { healthy: boolean; sections: Array<{ name: string; status: string; message: string; details: string[] }> };

let project: TestProject;

beforeEach(async () => {
  project = await createTestProject();
  await commandBuild(project.dir, project.config, true);
  project.clearOutput();
});

afterEach(async () => {
  await project.cleanup();
});

async function editApp(file: string, edit: (content: string) => string): Promise<void> {
  const path = join(project.dir, 'app', file);
  await writeFile(path, edit(await readFile(path, 'utf-8')));
}

async function stampSection(): Promise<DoctorOut['sections'][number] | undefined> {
  await commandDoctor(project.dir, project.config, true);
  const out = project.json<DoctorOut>();
  // AX505 is a warning: it never makes the project unhealthy
  expect(out.healthy).toBe(true);
  return out.sections.find((s) => s.name === 'Scaffold Stamps');
}

const STAMP = /^\/\/ Scaffolded-By: @sysmara\/core@\S+$/m;

describe('commandDoctor scaffold stamps (AX505)', () => {
  it('passes for files scaffolded by the current release', async () => {
    expect(await stampSection()).toEqual({
      name: 'Scaffold Stamps',
      status: 'pass',
      message: 'Scaffolded files match the current layout',
      details: [],
    });
  });

  it('warns about a scaffolded file without a stamp (scaffolded before 0.9.0)', async () => {
    await editApp('capabilities/create_user.ts', (c) => c.replace(STAMP, '// (stamp removed)'));
    const section = await stampSection();
    expect(section?.status).toBe('warn');
    expect(section?.message).toBe('1 scaffolded file(s) predate the current layout');
    expect(section?.details).toEqual([
      "[AX505] Editable file 'app/capabilities/create_user.ts' has no Scaffolded-By stamp (scaffolded before @sysmara/core 0.9.0); the current scaffold layout is 0.9.0. " +
        "Move 'app/capabilities/create_user.ts' aside, run \"sysmara build\" to scaffold the current layout, then port your edits into it. See https://sysmara.com/docs/guides/upgrading/",
    ]);
  });

  it('warns about a server.ts stamped by an older release', async () => {
    await editApp('server.ts', (c) => c.replace(STAMP, '// Scaffolded-By: @sysmara/core@0.8.3'));
    const section = await stampSection();
    expect(section?.status).toBe('warn');
    expect(section?.details).toHaveLength(1);
    expect(section?.details[0]).toContain("[AX505] Editable file 'app/server.ts' was scaffolded by @sysmara/core@0.8.3; the current scaffold layout is 0.9.0.");
  });

  it('accepts a prerelease of the layout version', async () => {
    await editApp('policies/user_creation_policy.ts', (c) => c.replace(STAMP, '// Scaffolded-By: @sysmara/core@0.9.0-0'));
    expect((await stampSection())?.status).toBe('pass');
  });

  it('prints the warning in text mode', async () => {
    await editApp('entities/user.ts', (c) => c.replace(STAMP, ''));
    await commandDoctor(project.dir, project.config, false);
    const out = project.stdout();
    expect(out).toContain('[WARN] Scaffold Stamps: 1 scaffolded file(s) predate the current layout');
    expect(out).toContain("[AX505] Editable file 'app/entities/user.ts' has no Scaffolded-By stamp");
    expect(out).toContain('System is healthy.');
  });
});
