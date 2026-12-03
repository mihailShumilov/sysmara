import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFilesBatched, writeMissingFilesBatched, WRITE_CONCURRENCY } from '../../src/cli/fs-batch.js';

describe('cli/fs-batch', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-fsbatch-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes many files across nested directories', async () => {
    const files = Array.from({ length: WRITE_CONCURRENCY * 3 + 7 }, (_, i) => ({
      path: join(dir, `d${i % 5}`, `sub${i % 3}`, `f${i}.txt`),
      content: `content ${i}`,
    }));
    await writeFilesBatched(files);
    for (const f of files) {
      expect(await readFile(f.path, 'utf-8')).toBe(f.content);
    }
  });

  it('lets the last entry win when a path repeats', async () => {
    const p = join(dir, 'a', 'x.txt');
    await writeFilesBatched([
      { path: p, content: 'first' },
      { path: join(dir, 'b.txt'), content: 'b' },
      { path: p, content: 'last' },
    ]);
    expect(await readFile(p, 'utf-8')).toBe('last');
  });

  it('rejects when a write fails', async () => {
    await writeFile(join(dir, 'blocker'), 'not a directory');
    await expect(
      writeFilesBatched([{ path: join(dir, 'blocker', 'x.txt'), content: 'x' }]),
    ).rejects.toThrow();
  });

  it('writes only missing files and reports results in input order', async () => {
    await mkdir(join(dir, 'keep'), { recursive: true });
    await writeFile(join(dir, 'keep', 'existing.ts'), 'user edit');
    const results = await writeMissingFilesBatched([
      { path: join(dir, 'new', 'one.ts'), content: 'one' },
      { path: join(dir, 'keep', 'existing.ts'), content: 'overwritten?' },
      { path: join(dir, 'new', 'two.ts'), content: 'two' },
      { path: join(dir, 'new', 'one.ts'), content: 'duplicate' },
    ]);
    expect(results).toEqual([true, false, true, false]);
    expect(await readFile(join(dir, 'keep', 'existing.ts'), 'utf-8')).toBe('user edit');
    expect(await readFile(join(dir, 'new', 'one.ts'), 'utf-8')).toBe('one');
    expect(await readFile(join(dir, 'new', 'two.ts'), 'utf-8')).toBe('two');
  });

  it('handles an empty batch', async () => {
    await writeFilesBatched([]);
    expect(await writeMissingFilesBatched([])).toEqual([]);
  });
});
