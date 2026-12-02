import { describe, it, expect } from 'vitest';
import {
  formatHelp,
  normalizeDbProvider,
  normalizeOrmAdapter,
  parseFlags,
  parsePortFlag,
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

describe('formatHelp', () => {
  const help = formatHelp('1.2.3');

  it('includes the version', () => {
    expect(help).toContain('sysmara v1.2.3');
  });

  it('documents the accepted --db values', () => {
    expect(help).toContain('init [--db <postgresql|mysql|sqlite>]');
    expect(help).not.toContain('<pg|mysql|sqlite>');
  });

  it('documents build --no-implement', () => {
    expect(help).toMatch(/^\s+build \[--no-implement\]/m);
  });
});
