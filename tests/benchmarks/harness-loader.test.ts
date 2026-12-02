import { describe, it, expect } from 'vitest';
import { isHarnessMissingError, loadHarness, HARNESS_MISSING_MESSAGE } from '../../src/cli/harness.js';

function moduleNotFound(path: string): Error {
  const err = new Error(`Cannot find module '${path}' imported from /x/dist/cli/index.js`) as NodeJS.ErrnoException;
  err.code = 'ERR_MODULE_NOT_FOUND';
  return err;
}

describe('benchmark harness lazy loading', () => {
  it('recognises a missing harness module', () => {
    expect(isHarnessMissingError(moduleNotFound('/x/dist/cli/commands/benchmark.js'))).toBe(true);
    expect(isHarnessMissingError(moduleNotFound('/x/dist/cli/commands/scalability.js'))).toBe(true);
    expect(isHarnessMissingError(moduleNotFound('/x/dist/benchmarks/index.js'))).toBe(true);
  });

  it('does not swallow unrelated errors', () => {
    expect(isHarnessMissingError(moduleNotFound('/x/node_modules/yaml/index.js'))).toBe(false);
    expect(isHarnessMissingError(new Error('/x/dist/benchmarks/index.js exploded'))).toBe(false);
    expect(isHarnessMissingError('nope')).toBe(false);
  });

  it('returns null and prints guidance when the harness is absent', async () => {
    const messages: string[] = [];
    const mod = await loadHarness(
      () => Promise.reject(moduleNotFound('/x/dist/cli/commands/benchmark.js')),
      (m) => messages.push(m),
    );
    expect(mod).toBeNull();
    expect(messages).toEqual([HARNESS_MISSING_MESSAGE]);
  });

  it('rethrows other failures', async () => {
    await expect(loadHarness(() => Promise.reject(new Error('boom')), () => {})).rejects.toThrow('boom');
  });

  it('loads the real harness from a source checkout', async () => {
    const mod = await loadHarness(() => import('../../src/cli/commands/benchmark.js'));
    expect(typeof mod?.commandBenchmarkList).toBe('function');
  });
});
