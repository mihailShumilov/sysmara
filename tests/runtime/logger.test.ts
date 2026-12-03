import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MockInstance } from 'vitest';
import { Logger } from '../../src/runtime/logger.js';
import type { LogLevel } from '../../src/runtime/logger.js';

type ConsoleSpy = MockInstance<(...args: unknown[]) => void>;

let log: ConsoleSpy;
let warn: ConsoleSpy;
let error: ConsoleSpy;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'));
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function emitAll(logger: Logger): void {
  logger.debug('d');
  logger.info('i');
  logger.warn('w');
  logger.error('e');
}

describe('Logger level filtering', () => {
  it.each<[LogLevel, number, number, number]>([
    ['debug', 2, 1, 1],
    ['info', 1, 1, 1],
    ['warn', 0, 1, 1],
    ['error', 0, 0, 1],
  ])('at level %s emits %i stdout, %i warn and %i error lines', (level, stdout, warnings, errors) => {
    emitAll(new Logger(level));
    expect(log).toHaveBeenCalledTimes(stdout);
    expect(warn).toHaveBeenCalledTimes(warnings);
    expect(error).toHaveBeenCalledTimes(errors);
  });

  it('defaults to info', () => {
    emitAll(new Logger());
    expect(log.mock.calls.map((c) => c[0])).toEqual(['[INFO] [2026-01-02T03:04:05.000Z] i']);
  });
});

describe('Logger line format', () => {
  it('prefixes the level and ISO timestamp', () => {
    new Logger('debug').debug('hello');
    expect(log).toHaveBeenCalledWith('[DEBUG] [2026-01-02T03:04:05.000Z] hello');
  });

  it('appends structured data as JSON', () => {
    new Logger().warn('slow query', { ms: 120, table: 'todo' });
    expect(warn).toHaveBeenCalledWith('[WARN] [2026-01-02T03:04:05.000Z] slow query {"ms":120,"table":"todo"}');
  });

  it('omits an empty data object', () => {
    new Logger().error('boom', {});
    expect(error).toHaveBeenCalledWith('[ERROR] [2026-01-02T03:04:05.000Z] boom');
  });

  it('routes data-bearing info lines to stdout', () => {
    new Logger().info('started', { port: 3000 });
    expect(log).toHaveBeenCalledWith('[INFO] [2026-01-02T03:04:05.000Z] started {"port":3000}');
  });
});
