import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { constraintKind, constraintViolationError } from '../../src/runtime/constraint-errors.js';
import { ConflictError, ValidationError } from '../../src/runtime/errors.js';
import { SqliteDriver } from '../../src/database/adapters/sysmara-orm/driver.js';

/** A driver-style error: an Error with a `code` (and optional extra props). */
function dbError(code: string, message = 'db failure', extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), { code }, extra);
}

describe('constraintKind', () => {
  it.each([
    // SQLite (better-sqlite3 extended result codes)
    ['SQLITE_CONSTRAINT_NOTNULL', 'not_null'],
    ['SQLITE_CONSTRAINT_CHECK', 'check'],
    ['SQLITE_CONSTRAINT_UNIQUE', 'unique'],
    ['SQLITE_CONSTRAINT_PRIMARYKEY', 'unique'],
    ['SQLITE_CONSTRAINT_FOREIGNKEY', 'foreign_key'],
    // PostgreSQL SQLSTATE
    ['23502', 'not_null'],
    ['23514', 'check'],
    ['23505', 'unique'],
    ['23503', 'foreign_key'],
    // MySQL (mysql2)
    ['ER_BAD_NULL_ERROR', 'not_null'],
    ['ER_NO_DEFAULT_FOR_FIELD', 'not_null'],
    ['ER_CHECK_CONSTRAINT_VIOLATED', 'check'],
    ['ER_DUP_ENTRY', 'unique'],
    ['ER_NO_REFERENCED_ROW_2', 'foreign_key'],
    ['ER_ROW_IS_REFERENCED_2', 'foreign_key'],
  ])('classifies %s as %s', (code, kind) => {
    expect(constraintKind(dbError(code))).toBe(kind);
  });

  it.each([
    ['an unrelated code', dbError('ECONNREFUSED')],
    ['a code-less error', new Error('NOT NULL constraint failed: user.role')],
    ['a non-error', 'boom'],
    ['null', null],
    ['a numeric code', Object.assign(new Error('x'), { code: 23505 })],
  ])('returns null for %s', (_label, err) => {
    expect(constraintKind(err)).toBeNull();
  });
});

describe('constraintViolationError', () => {
  it('maps NOT NULL to 400 VALIDATION_ERROR naming the field (sqlite, pg, mysql)', () => {
    const cases = [
      dbError('SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: user.role'),
      dbError('23502', 'null value in column "role" violates not-null constraint', { column: 'role' }),
      dbError('ER_BAD_NULL_ERROR', "Column 'role' cannot be null"),
      dbError('ER_NO_DEFAULT_FOR_FIELD', "Field 'role' doesn't have a default value"),
    ];
    for (const err of cases) {
      const mapped = constraintViolationError(err);
      expect(mapped).toBeInstanceOf(ValidationError);
      expect(mapped?.statusCode).toBe(400);
      expect(mapped?.message).toBe('Missing value for required field: role');
      expect(mapped?.details).toEqual({ constraint: 'not_null', field: 'role' });
    }
  });

  it('maps CHECK to 400 VALIDATION_ERROR without echoing the database message', () => {
    const mapped = constraintViolationError(dbError('SQLITE_CONSTRAINT_CHECK', 'CHECK constraint failed: chk_user_age'));
    expect(mapped).toBeInstanceOf(ValidationError);
    expect(mapped?.message).toBe('A field value violates a constraint');
    expect(mapped?.details).toEqual({ constraint: 'check' });
  });

  it('maps UNIQUE to 409 CONFLICT', () => {
    const mapped = constraintViolationError(dbError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: user.email'));
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.statusCode).toBe(409);
    expect(mapped?.code).toBe('CONFLICT');
    expect(mapped?.details).toEqual({ constraint: 'unique', field: 'email' });
  });

  it('maps FOREIGN KEY to 409 CONFLICT', () => {
    const mapped = constraintViolationError(dbError('23503', 'violates foreign key constraint'));
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.details).toEqual({ constraint: 'foreign_key' });
  });

  it('returns null for other errors', () => {
    expect(constraintViolationError(new Error('boom'))).toBeNull();
  });
});

describe('constraintViolationError against real SQLite errors', () => {
  let driver: SqliteDriver;
  beforeEach(async () => {
    driver = new SqliteDriver(':memory:');
    await driver.connect();
    await driver.exec(`
      CREATE TABLE "team" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "member" (
        "id" TEXT PRIMARY KEY,
        "email" TEXT NOT NULL UNIQUE,
        "age" INTEGER CHECK ("age" >= 0),
        "team_id" TEXT,
        FOREIGN KEY ("team_id") REFERENCES "team" ("id")
      );
      INSERT INTO "team" ("id") VALUES ('t1');
      INSERT INTO "member" ("id", "email", "team_id") VALUES ('m1', 'a@x', 't1');
    `);
  });
  afterEach(async () => { await driver.disconnect(); });

  async function mapped(sql: string, params: unknown[]): Promise<{ status?: number; details?: Record<string, unknown> }> {
    try {
      await driver.query(sql, params);
    } catch (err) {
      const e = constraintViolationError(err);
      return { status: e?.statusCode, details: e?.details };
    }
    throw new Error('expected a constraint failure');
  }

  it('NOT NULL → 400', async () => {
    expect(await mapped('INSERT INTO "member" ("id", "email") VALUES ($1, $2)', ['m2', null]))
      .toEqual({ status: 400, details: { constraint: 'not_null', field: 'email' } });
  });

  it('CHECK → 400', async () => {
    expect(await mapped('INSERT INTO "member" ("id", "email", "age") VALUES ($1, $2, $3)', ['m2', 'b@x', -1]))
      .toEqual({ status: 400, details: { constraint: 'check' } });
  });

  it('UNIQUE and PRIMARY KEY → 409', async () => {
    expect(await mapped('INSERT INTO "member" ("id", "email") VALUES ($1, $2)', ['m2', 'a@x']))
      .toEqual({ status: 409, details: { constraint: 'unique', field: 'email' } });
    expect(await mapped('INSERT INTO "member" ("id", "email") VALUES ($1, $2)', ['m1', 'c@x']))
      .toEqual({ status: 409, details: { constraint: 'unique', field: 'id' } });
  });

  it('FOREIGN KEY on insert and on delete → 409', async () => {
    expect(await mapped('INSERT INTO "member" ("id", "email", "team_id") VALUES ($1, $2, $3)', ['m2', 'd@x', 'ghost']))
      .toEqual({ status: 409, details: { constraint: 'foreign_key' } });
    expect(await mapped('DELETE FROM "team" WHERE "id" = $1', ['t1']))
      .toEqual({ status: 409, details: { constraint: 'foreign_key' } });
  });
});

describe('invalid values reported by the database are 400 VALIDATION_ERROR', () => {
  it.each([
    ['22P02', 'invalid input syntax for type uuid: "u1"'],
    ['22001', 'value too long for type character varying(255)'],
    ['22003', 'integer out of range'],
    ['22007', 'invalid input syntax for type timestamp'],
    ['22008', 'date/time field value out of range'],
    ['ER_DATA_TOO_LONG', "Data too long for column 'title' at row 1"],
    ['ER_TRUNCATED_WRONG_VALUE', "Truncated incorrect DOUBLE value: 'abc'"],
    ['ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', "Incorrect integer value: 'abc' for column 'views' at row 1"],
    ['ER_WRONG_VALUE_COUNT_ON_ROW', "Column count doesn't match value count at row 1"],
    ['ER_WARN_DATA_OUT_OF_RANGE', "Out of range value for column 'views' at row 1"],
  ])('%s → invalid_value', (code, message) => {
    expect(constraintKind(dbError(code, message))).toBe('invalid_value');
    const mapped = constraintViolationError(dbError(code, message));
    expect(mapped).toBeInstanceOf(ValidationError);
    expect(mapped?.statusCode).toBe(400);
    expect(mapped?.details).toMatchObject({ constraint: 'invalid_value' });
    // The database message is never echoed
    expect(mapped?.message).not.toContain(message);
  });

  it('names the column when MySQL reports it', () => {
    expect(constraintViolationError(dbError('ER_DATA_TOO_LONG', "Data too long for column 'title' at row 1"))?.details).toEqual({
      constraint: 'invalid_value',
      field: 'title',
    });
    expect(
      constraintViolationError(dbError('ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', "Incorrect integer value: 'abc' for column 'views' at row 1"))?.details,
    ).toEqual({ constraint: 'invalid_value', field: 'views' });
  });
});

describe('constraintViolationError cause', () => {
  it.each(['SQLITE_CONSTRAINT_NOTNULL', 'SQLITE_CONSTRAINT_CHECK', '22001', 'SQLITE_CONSTRAINT_UNIQUE', 'SQLITE_CONSTRAINT_FOREIGNKEY'])(
    'keeps the driver error %s as cause',
    (code) => {
      const driverError = dbError(code, 'constraint failed');
      expect(constraintViolationError(driverError)?.cause).toBe(driverError);
    },
  );
});
