import { describe, it, expect } from 'vitest';
import {
  formatHelp,
  normalizeDbProvider,
  normalizeOrmAdapter,
  parseFlags,
  parsePortFlag,
  resolveInvocation,
  unknownFlags,
} from '../../src/cli/args.js';

describe('normalizeDbProvider', () => {
  it('defaults to postgresql when absent', () => {
    expect(normalizeDbProvider(undefined)).toBe('postgresql');
  });

  it.each([
    ['postgresql', 'postgresql'],
    ['pg', 'postgresql'],
    ['postgres', 'postgresql'],
    ['PG', 'postgresql'],
    ['mysql', 'mysql'],
    ['sqlite', 'sqlite'],
    ['SQLite', 'sqlite'],
  ])('maps %s to %s', (input, expected) => {
    expect(normalizeDbProvider(input)).toBe(expected);
  });

  it('rejects unknown values with a clear error', () => {
    expect(() => normalizeDbProvider('oracle')).toThrow(
      /Unknown --db value "oracle"\. Expected one of: postgresql \(aliases: pg, postgres\), mysql, sqlite/,
    );
  });

  it('rejects an empty value', () => {
    expect(() => normalizeDbProvider('')).toThrow(/Unknown --db value/);
  });
});

describe('normalizeOrmAdapter', () => {
  it('defaults to sysmara-orm', () => {
    expect(normalizeOrmAdapter(undefined)).toBe('sysmara-orm');
  });

  it.each(['sysmara-orm', 'prisma', 'drizzle', 'typeorm'])('accepts %s', (orm) => {
    expect(normalizeOrmAdapter(orm)).toBe(orm);
  });

  it('rejects unknown values with a clear error', () => {
    expect(() => normalizeOrmAdapter('sequelize')).toThrow(
      /Unknown --orm value "sequelize"\. Expected one of: sysmara-orm, prisma, drizzle, typeorm/,
    );
  });
});

describe('parsePortFlag', () => {
  it('returns the fallback when absent', () => {
    expect(parsePortFlag(undefined, 3000)).toBe(3000);
  });

  it('parses a valid port', () => {
    expect(parsePortFlag('8080', 3000)).toBe(8080);
    expect(parsePortFlag('0', 3000)).toBe(0);
  });

  it.each(['abc', '-1', '65536', '80x', ''])('rejects %j', (raw) => {
    expect(() => parsePortFlag(raw, 3000)).toThrow(/Invalid --port value/);
  });
});

describe('parseFlags', () => {
  it('separates positionals, flags and --json', () => {
    const parsed = parseFlags(['init', '--db', 'pg', '--orm=prisma', '--no-implement', '--json']);
    expect(parsed.positional).toEqual(['init']);
    expect(parsed.json).toBe(true);
    expect(parsed.flags).toEqual({ db: 'pg', orm: 'prisma', 'no-implement': 'true' });
  });
});

describe('resolveInvocation (--help / --version / unknown flags)', () => {
  it.each([
    [[]],
    [['help']],
    [['--help']],
    [['-h']],
    [['build', '--help']],
    [['build', '-h']],
    [['init', '--db', 'sqlite', '--help']],
    [['--json', 'start', '--port', '3000', '-h']],
    [['flow', 'run', 'x', '--help', '--input', '{}']],
  ])('%j prints help and never runs the command', (args) => {
    expect(resolveInvocation(args)).toEqual({ kind: 'help' });
  });

  it.each([[['--version']], [['-v']], [['build', '--version']]])('%j prints the version', (args) => {
    expect(resolveInvocation(args)).toEqual({ kind: 'version' });
  });

  it('dispatches a command with its parsed args and no warnings for known flags', () => {
    expect(resolveInvocation(['init', '--db', 'pg', '--no-implement', '--json'])).toEqual({
      kind: 'command',
      parsed: { positional: ['init'], json: true, flags: { db: 'pg', 'no-implement': 'true' } },
      warnings: [],
    });
    for (const args of [['start', '--port=0', '--host', 'h', '--no-schema'], ['flow', 'run', 'f', '--input', '{"a":1}']]) {
      expect(resolveInvocation(args)).toMatchObject({ kind: 'command', warnings: [] });
    }
  });

  it('warns about unknown flags (they are ignored, documented legacy usage keeps working)', () => {
    const inv = resolveInvocation(['validate', '--spec-dir', 'x/system', '--verbose']);
    expect(inv.kind).toBe('command');
    expect(inv.kind === 'command' ? inv.warnings : []).toEqual([
      'Unknown option --spec-dir for "validate" (ignored). Run "sysmara help" for usage.',
      'Unknown option --verbose for "validate" (ignored). Run "sysmara help" for usage.',
    ]);
  });

  it('unknownFlags lists flags a command does not accept', () => {
    expect(unknownFlags('build', { 'no-implement': 'true', db: 'pg' })).toEqual(['db']);
    expect(unknownFlags('init', { db: 'pg', orm: 'prisma', 'no-implement': 'true' })).toEqual([]);
    expect(unknownFlags(undefined, { x: '1' })).toEqual(['x']);
  });

  it('keeps a trailing valueless flag instead of dropping it silently', () => {
    expect(parseFlags(['build', '--verbose']).flags).toEqual({ verbose: 'true' });
  });
});

describe('formatHelp', () => {
  const help = formatHelp('1.2.3');

  it('includes the version', () => {
    expect(help).toContain('sysmara v1.2.3');
  });

  it('documents the accepted --db values', () => {
    expect(help).toContain('init [--db <postgresql|mysql|sqlite>]');
    expect(help).not.toContain('<pg|mysql|sqlite>');
  });

  it('mentions that --help works after any command', () => {
    expect(help).toMatch(/--help, -h\s+Show this help \(also after any command; the command is not run\)/);
  });

  it('documents build --no-implement', () => {
    expect(help).toMatch(/^\s+build \[--no-implement\]/m);
  });
});
