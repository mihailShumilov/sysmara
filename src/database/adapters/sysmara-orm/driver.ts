/**
 * @module database/adapters/sysmara-orm/driver
 * Unified database driver abstraction for SysMARA ORM.
 * Supports PostgreSQL, MySQL, and SQLite through optional peer dependencies.
 * Falls back to an in-memory store when no database driver is available.
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { DatabaseProvider } from '../../adapter.js';

/**
 * A single row returned from a database query.
 */
export type Row = Record<string, unknown>;

/**
 * Result of a query execution.
 */
export interface QueryResult {
  rows: Row[];
  rowCount: number;
}

/**
 * Unified database driver interface.
 */
export interface DatabaseDriver {
  /** The database provider this driver connects to. */
  readonly provider: DatabaseProvider;

  /**
   * Opens a connection to the database.
   */
  connect(): Promise<void>;

  /**
   * Closes the database connection.
   */
  disconnect(): Promise<void>;

  /**
   * Executes a parameterized SQL query.
   * Uses $1, $2... placeholders (PostgreSQL style).
   * MySQL/SQLite drivers convert to their native placeholder format.
   *
   * @param sql - The parameterized SQL string
   * @param params - The parameter values
   * @returns The query result
   */
  query(sql: string, params?: unknown[]): Promise<QueryResult>;

  /**
   * Executes raw SQL (e.g. for schema creation).
   * Statements may be separated by semicolons.
   */
  exec(sql: string): Promise<void>;

  /**
   * Returns true if the driver is connected.
   */
  isConnected(): boolean;
}

/**
 * Converts PostgreSQL-style $1, $2 placeholders to ? placeholders for MySQL/SQLite.
 */
function convertPlaceholders(sql: string): string {
  return sql.replace(/\$(\d+)/g, '?');
}

/**
 * Converts parameter values the MySQL/SQLite client libraries cannot bind as
 * booleans: `true`/`false` become `1`/`0` (better-sqlite3 rejects booleans;
 * MySQL stores them in `TINYINT(1)` anyway). Reads convert them back — see
 * the repository, which knows which columns are booleans.
 */
function bindableParams(params: unknown[]): unknown[] {
  return params.map((value) => (typeof value === 'boolean' ? (value ? 1 : 0) : value));
}

/**
 * Reorders params for MySQL/SQLite when converting from $N placeholders.
 * PostgreSQL $1, $2 can be in any order, so we need to map them correctly.
 */
function reorderParams(sql: string, params: unknown[]): unknown[] {
  const matches = [...sql.matchAll(/\$(\d+)/g)];
  if (matches.length === 0) return params;
  return matches.map(m => params[parseInt(m[1] ?? '0', 10) - 1]);
}

/**
 * Rewrites a PostgreSQL-flavoured script for MySQL: `"identifier"` becomes
 * `` `identifier` ``, `--` line comments and block comments are dropped, and the
 * script is split into statements on top-level semicolons. Single-quoted string
 * literals (including `''` escapes) are copied verbatim, so double quotes and
 * semicolons inside them are preserved.
 *
 * @param sql - The script to rewrite
 * @returns The non-empty, trimmed statements in order
 */
export function toMysqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql.charAt(i);
    const next = sql.charAt(i + 1);
    if (ch === "'") {
      // String literal: copy through the closing quote, honouring '' and \' escapes
      let j = i + 1;
      while (j < sql.length) {
        const c = sql.charAt(j);
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === "'") {
          if (sql.charAt(j + 1) === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      current += sql.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '"') {
      const end = sql.indexOf('"', i + 1);
      const stop = end === -1 ? sql.length : end;
      current += '`' + sql.slice(i + 1, stop).replace(/`/g, '``') + '`';
      i = stop + 1;
    } else if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      current += ' ';
    } else if (ch === ';') {
      statements.push(current);
      current = '';
      i++;
    } else {
      current += ch;
      i++;
    }
  }
  statements.push(current);
  return statements.map(stmt => stmt.trim()).filter(stmt => stmt.length > 0);
}

/** Matches a trailing `RETURNING *` clause (PostgreSQL/SQLite only). */
const TRAILING_RETURNING_ALL = /\s+RETURNING\s+\*\s*;?\s*$/i;

/**
 * Given a match of `(cols) VALUES (vals)`, returns the bound value for `column`
 * when its value is a `$N` placeholder; otherwise `undefined`.
 */
function placeholderValueFor(match: RegExpExecArray | null, column: string, params: unknown[]): unknown {
  const cols = match?.[1];
  const vals = match?.[2];
  if (cols === undefined || vals === undefined) return undefined;
  const index = cols.split(',').map(c => c.trim().replace(/["`]/g, '')).indexOf(column);
  if (index === -1) return undefined;
  const placeholder = /^\$(\d+)$/.exec(vals.split(',')[index]?.trim() ?? '');
  return placeholder?.[1] === undefined ? undefined : params[parseInt(placeholder[1], 10) - 1];
}

/**
 * Returns the bound value assigned to `column` in a SET clause body
 * (`"col" = $N, ...`), or `undefined` if the column is not assigned a placeholder.
 */
function assignedValue(setBody: string, column: string, params: unknown[]): unknown {
  for (const clause of setBody.split(',')) {
    const m = /^\s*["`]?(\w+)["`]?\s*=\s*\$(\d+)\s*$/.exec(clause);
    if (m?.[1] === column && m[2] !== undefined) return params[parseInt(m[2], 10) - 1];
  }
  return undefined;
}

// ─── PostgreSQL Driver ───────────────────────────────────────────────

/**
 * PostgreSQL driver using the `pg` package.
 */
export class PostgresDriver implements DatabaseDriver {
  readonly provider: DatabaseProvider = 'postgresql';
  private pool: unknown = null;
  private connected = false;

  constructor(private connectionString: string) {}

  async connect(): Promise<void> {
    try {
      // Dynamic import so pg is an optional peer dependency
      const pg = await import('pg');
      const Pool = pg.default?.Pool ?? pg.Pool;
      this.pool = new Pool({ connectionString: this.connectionString });
      // Test connection
      const pool = this.pool as { query(sql: string): Promise<unknown>; };
      await pool.query('SELECT 1');
      this.connected = true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Cannot find module') || message.includes('MODULE_NOT_FOUND') || message.includes('ERR_MODULE_NOT_FOUND')) {
        throw new Error(
          'PostgreSQL driver requires the "pg" package. Install it:\n' +
          '  npm install pg\n' +
          '  npm install -D @types/pg',
          { cause: err },
        );
      }
      throw new Error(`Failed to connect to PostgreSQL: ${message}`, { cause: err });
    }
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      const pool = this.pool as { end(): Promise<void> };
      await pool.end();
      this.pool = null;
      this.connected = false;
    }
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    if (!this.pool) throw new Error('PostgreSQL driver not connected');
    const pool = this.pool as { query(sql: string, params: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }> };
    const result = await pool.query(sql, params);
    return {
      rows: result.rows,
      rowCount: result.rowCount ?? result.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    if (!this.pool) throw new Error('PostgreSQL driver not connected');
    const pool = this.pool as { query(sql: string): Promise<unknown> };
    await pool.query(sql);
  }

  isConnected(): boolean {
    return this.connected;
  }
}

// ─── MySQL Driver ────────────────────────────────────────────────────

/**
 * MySQL driver using the `mysql2` package.
 */
export class MysqlDriver implements DatabaseDriver {
  readonly provider: DatabaseProvider = 'mysql';
  private pool: unknown = null;
  private connected = false;

  constructor(private connectionString: string) {}

  async connect(): Promise<void> {
    try {
      const mysql2 = await import('mysql2/promise');
      const createPool = mysql2.default?.createPool ?? mysql2.createPool;
      this.pool = createPool(this.connectionString);
      // Test connection
      const pool = this.pool as { query(sql: string): Promise<unknown> };
      await pool.query('SELECT 1');
      this.connected = true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Cannot find module') || message.includes('MODULE_NOT_FOUND') || message.includes('ERR_MODULE_NOT_FOUND')) {
        throw new Error(
          'MySQL driver requires the "mysql2" package. Install it:\n' +
          '  npm install mysql2',
          { cause: err },
        );
      }
      throw new Error(`Failed to connect to MySQL: ${message}`, { cause: err });
    }
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      const pool = this.pool as { end(): Promise<void> };
      await pool.end();
      this.pool = null;
      this.connected = false;
    }
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    if (!this.pool) throw new Error('MySQL driver not connected');
    // MySQL has no RETURNING clause: emulate it with a follow-up SELECT.
    if (TRAILING_RETURNING_ALL.test(sql)) {
      return this.queryReturning(sql.replace(TRAILING_RETURNING_ALL, ''), params);
    }
    const { rows, rowCount } = await this.run(sql, params);
    return { rows, rowCount };
  }

  /**
   * Sends one PostgreSQL-style statement to MySQL: `$N` placeholders become `?`
   * (with params reordered), identifiers are backtick-quoted (string literals
   * untouched).
   */
  private async run(sql: string, params: unknown[]): Promise<QueryResult & { insertId?: unknown }> {
    const pool = this.pool as { query(sql: string, params: unknown[]): Promise<[unknown, unknown]> };

    const reorderedParams = bindableParams(reorderParams(sql, params));
    const convertedSql = convertPlaceholders(sql);
    const mysqlSql = toMysqlStatements(convertedSql).join('; ');

    const [rows] = await pool.query(mysqlSql, reorderedParams);
    if (Array.isArray(rows)) {
      return { rows: rows as Row[], rowCount: rows.length };
    }
    // INSERT/UPDATE/DELETE resolve to a ResultSetHeader (OkPacket) with affectedRows
    const header = rows as { affectedRows?: unknown; insertId?: unknown } | null;
    const affected = header?.affectedRows;
    return {
      rows: [],
      rowCount: typeof affected === 'number' ? affected : 0,
      insertId: header?.insertId,
    };
  }

  /**
   * Emulates `INSERT/UPDATE ... RETURNING *`. INSERT re-reads the row by the
   * provided `id` (or MySQL's `insertId`); UPDATE re-reads the rows matching the
   * same WHERE clause (following a changed `id`). UPDATE always re-reads because
   * MySQL's affectedRows is 0 when the new values equal the old ones.
   *
   * @param sql - The statement with its `RETURNING *` already removed
   * @param params - The statement parameters
   */
  private async queryReturning(sql: string, params: unknown[]): Promise<QueryResult> {
    const target = /^\s*(INSERT\s+INTO|UPDATE)\s+["`]?(\w+)["`]?/i.exec(sql);
    const verb = target?.[1];
    const table = target?.[2];
    if (verb === undefined || table === undefined) {
      throw new Error(`MySQL driver cannot emulate RETURNING for: ${sql.trim()}`);
    }

    const written = await this.run(sql, params);

    if (/^INSERT/i.test(verb)) {
      const provided = placeholderValueFor(/\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i.exec(sql), 'id', params);
      const insertId = written.insertId;
      const id = provided ?? (typeof insertId === 'number' && insertId !== 0 ? insertId : undefined);
      if (id === undefined) return { rows: [], rowCount: written.rowCount };
      const selected = await this.run(`SELECT * FROM "${table}" WHERE "id" = $1`, [id]);
      return { rows: selected.rows, rowCount: selected.rows.length };
    }

    const setMatch = /\bSET\s+(.+?)(?:\s+WHERE\s+|$)/is.exec(sql);
    const newId = setMatch?.[1] === undefined ? undefined : assignedValue(setMatch[1], 'id', params);
    const where = /\sWHERE\s+(.+)$/is.exec(sql)?.[1];
    const selected = newId !== undefined
      ? await this.run(`SELECT * FROM "${table}" WHERE "id" = $1`, [newId])
      : await this.run(`SELECT * FROM "${table}"${where === undefined ? '' : ` WHERE ${where}`}`, params);
    return { rows: selected.rows, rowCount: selected.rows.length };
  }

  async exec(sql: string): Promise<void> {
    if (!this.pool) throw new Error('MySQL driver not connected');
    const pool = this.pool as { query(sql: string): Promise<unknown> };

    // Strip comments, backtick-quote identifiers and split into statements
    for (const stmt of toMysqlStatements(sql)) {
      // Skip PostgreSQL-specific statements
      if (/^CREATE\s+EXTENSION\b/i.test(stmt)) continue;
      await pool.query(stmt);
    }
  }

  isConnected(): boolean {
    return this.connected;
  }
}

// ─── SQLite Driver ───────────────────────────────────────────────────

/**
 * Extracts the file path from a SQLite connection string, stripping a
 * `sqlite://` or `file:` prefix. An empty path means `:memory:`.
 */
function sqliteFilePath(connectionString: string): string {
  let dbPath = connectionString;
  if (dbPath.startsWith('sqlite://')) dbPath = dbPath.slice('sqlite://'.length);
  if (dbPath.startsWith('file:')) dbPath = dbPath.slice('file:'.length);
  return dbPath === '' ? ':memory:' : dbPath;
}

/** True for SQLite's special in-memory (`:memory:`) database names. */
function isSqliteMemoryPath(dbPath: string): boolean {
  return dbPath.startsWith(':memory:');
}

/**
 * Resolves a relative file path in a SQLite connection string against `baseDir`
 * (the project root), so `file:./data/dev.db` does not depend on the process cwd.
 * In-memory connection strings are returned unchanged.
 *
 * @param connectionString - `file:<path>`, `sqlite://<path>` or a bare path
 * @param baseDir - Directory relative paths are resolved against
 * @returns The absolute database file path, or the input for in-memory databases
 */
export function resolveSqliteConnection(connectionString: string, baseDir: string): string {
  const dbPath = sqliteFilePath(connectionString);
  return isSqliteMemoryPath(dbPath) ? connectionString : resolve(baseDir, dbPath);
}

/** Maximum number of prepared statements the SQLite driver keeps per connection. */
const SQLITE_STATEMENT_CACHE_SIZE = 256;

/** The subset of a better-sqlite3 `Statement` the driver uses. */
interface SqliteStatement {
  readonly reader: boolean;
  all(...params: unknown[]): Row[];
  run(...params: unknown[]): { changes: number };
}

/**
 * SQLite driver using the `better-sqlite3` package.
 * Note: better-sqlite3 is synchronous, but we wrap in async for interface consistency.
 */
export class SqliteDriver implements DatabaseDriver {
  readonly provider: DatabaseProvider = 'sqlite';
  private db: unknown = null;
  private connected = false;
  /** LRU cache of prepared statements keyed by the converted (`?`) SQL text. */
  private statements = new Map<string, SqliteStatement>();

  constructor(private filePath: string) {}

  async connect(): Promise<void> {
    try {
      const betterSqlite3 = await import('better-sqlite3');
      const Database = betterSqlite3.default ?? betterSqlite3;
      const dbPath = sqliteFilePath(this.filePath);
      // better-sqlite3 cannot create the parent directory (e.g. ./data of file:./data/dev.db).
      if (!isSqliteMemoryPath(dbPath)) {
        mkdirSync(dirname(dbPath), { recursive: true });
      }
      this.db = (Database as unknown as (path: string) => unknown)(dbPath);
      // Enable WAL mode for better performance
      const db = this.db as { pragma(sql: string): unknown };
      db.pragma('journal_mode = WAL');
      this.connected = true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Cannot find module') || message.includes('MODULE_NOT_FOUND') || message.includes('ERR_MODULE_NOT_FOUND')) {
        throw new Error(
          'SQLite driver requires the "better-sqlite3" package. Install it:\n' +
          '  npm install better-sqlite3\n' +
          '  npm install -D @types/better-sqlite3',
          { cause: err },
        );
      }
      throw new Error(`Failed to open SQLite database: ${message}`, { cause: err });
    }
  }

  async disconnect(): Promise<void> {
    if (this.db) {
      const db = this.db as { close(): void };
      db.close();
      this.db = null;
      this.statements.clear();
      this.connected = false;
    }
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    if (!this.db) throw new Error('SQLite driver not connected');

    const stmt = this.prepare(convertPlaceholders(sql));
    const reorderedParams = bindableParams(reorderParams(sql, params));

    // Statements that return data (SELECT, WITH, ... RETURNING) use all();
    // SQLite >= 3.35 executes RETURNING natively.
    if (stmt.reader) {
      const rows = stmt.all(...reorderedParams);
      return { rows, rowCount: rows.length };
    }
    const result = stmt.run(...reorderedParams);
    return { rows: [], rowCount: result.changes };
  }

  /**
   * Returns a cached prepared statement for `sql`, preparing it on first use.
   * The cache is LRU-bounded and is cleared by exec() and disconnect().
   */
  private prepare(sql: string): SqliteStatement {
    const cached = this.statements.get(sql);
    if (cached) {
      // Refresh recency: Map iteration order is insertion order.
      this.statements.delete(sql);
      this.statements.set(sql, cached);
      return cached;
    }
    const db = this.db as { prepare(sql: string): SqliteStatement };
    const stmt = db.prepare(sql);
    if (this.statements.size >= SQLITE_STATEMENT_CACHE_SIZE) {
      const oldest = this.statements.keys().next().value;
      if (oldest !== undefined) this.statements.delete(oldest);
    }
    this.statements.set(sql, stmt);
    return stmt;
  }

  async exec(sql: string): Promise<void> {
    if (!this.db) throw new Error('SQLite driver not connected');
    const db = this.db as { exec(sql: string): void };

    // Remove PostgreSQL-specific statements
    const cleanedSql = sql
      .split('\n')
      .filter(line => !line.trim().startsWith('CREATE EXTENSION'))
      .join('\n');

    // Remove RETURNING clauses for exec (schema creation)
    const noReturning = cleanedSql.replace(/\s+RETURNING\s+\*/gi, '');
    // exec() runs DDL and migrations; drop cached statements so none outlive a schema change.
    this.statements.clear();
    db.exec(noReturning);
  }

  isConnected(): boolean {
    return this.connected;
  }
}

// ─── In-Memory Driver (fallback) ────────────────────────────────────

/**
 * The SELECT shape the in-memory driver understands. Capture groups:
 * 1 column list, 2 WHERE body, 3 ORDER BY column, 4 direction, 5 LIMIT token,
 * 6 OFFSET token.
 */
const SELECT_PATTERN = new RegExp(
  '^\\s*SELECT\\s+(.+?)\\s+FROM\\s+["`]?\\w+["`]?' +
    '(?:\\s+WHERE\\s+(.+?))?' +
    '(?:\\s+ORDER\\s+BY\\s+["`]?(\\w+)["`]?(?:\\s+(ASC|DESC))?)?' +
    '(?:\\s+LIMIT\\s+(\\$\\d+|\\d+))?' +
    '(?:\\s+OFFSET\\s+(\\$\\d+|\\d+))?' +
    '\\s*;?\\s*$',
  'is',
);

/** UPDATE shape: 1 SET body, 2 optional WHERE body; trailing `RETURNING *` allowed. */
const UPDATE_PATTERN = /^\s*UPDATE\s+["`]?\w+["`]?\s+SET\s+(.+?)(?:\s+WHERE\s+(.+?))?(?:\s+RETURNING\s+\*)?\s*;?\s*$/is;

/** DELETE shape: 1 optional WHERE body. */
const DELETE_PATTERN = /^\s*DELETE\s+FROM\s+["`]?\w+["`]?(?:\s+WHERE\s+(.+?))?\s*;?\s*$/is;

/** A single `"col" = $N` comparison (WHERE condition or SET assignment). */
const COLUMN_EQUALS_PARAM = /^\s*["`]?(\w+)["`]?\s*=\s*(\$\d+)\s*$/;

/** Storage-class rank following SQLite ordering: NULL < numeric < text < other. */
function sqlTypeRank(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return 1;
  if (typeof value === 'string') return 2;
  return 3;
}

/**
 * Compares two column values the way SQLite's default BINARY collation does.
 */
function compareSqlValues(a: unknown, b: unknown): number {
  const rankA = sqlTypeRank(a);
  const rankB = sqlTypeRank(b);
  if (rankA !== rankB) return rankA - rankB;
  if (rankA === 1) return Number(a) - Number(b);
  if (rankA === 2) {
    const sa = String(a);
    const sb = String(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  return 0;
}

/** A `FOREIGN KEY (column) REFERENCES refTable (refColumn)` constraint of `table`. */
interface ForeignKey {
  table: string;
  column: string;
  refTable: string;
  refColumn: string;
}

/** `CREATE TABLE [IF NOT EXISTS] "name"` — group 1 is the table name. */
const CREATE_TABLE_PATTERN = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?/gi;

/** `FOREIGN KEY ("col") REFERENCES "table" ("col")` — groups: column, referenced table, referenced column. */
const FOREIGN_KEY_PATTERN = /FOREIGN\s+KEY\s*\(\s*["`]?(\w+)["`]?\s*\)\s*REFERENCES\s+["`]?(\w+)["`]?\s*\(\s*["`]?(\w+)["`]?\s*\)/gi;

/**
 * Parses the FOREIGN KEY constraints declared by the CREATE TABLE statements in `sql`.
 *
 * @param sql - A DDL script (e.g. the output of generateSchema)
 * @returns The constraints, attributed to the table whose statement declares them
 */
function parseForeignKeys(sql: string): ForeignKey[] {
  const starts = [...sql.matchAll(CREATE_TABLE_PATTERN)];
  const keys: ForeignKey[] = [];
  starts.forEach((start, i) => {
    const table = start[1];
    if (table === undefined) return;
    const body = sql.slice(start.index, starts[i + 1]?.index ?? sql.length);
    for (const fk of body.matchAll(FOREIGN_KEY_PATTERN)) {
      const [, column, refTable, refColumn] = fk;
      if (column !== undefined && refTable !== undefined && refColumn !== undefined) {
        keys.push({ table, column, refTable, refColumn });
      }
    }
  });
  return keys;
}

/**
 * The error a real driver raises for a FOREIGN KEY violation, using the
 * emulated provider's error code so runtime/constraint-errors maps it to 409.
 */
function foreignKeyError(provider: DatabaseProvider, referenced: boolean): Error {
  const code = provider === 'postgresql'
    ? '23503'
    : provider === 'mysql'
      ? (referenced ? 'ER_ROW_IS_REFERENCED_2' : 'ER_NO_REFERENCED_ROW_2')
      : 'SQLITE_CONSTRAINT_FOREIGNKEY';
  return Object.assign(new Error('FOREIGN KEY constraint failed'), { code });
}

/** True when `value` is a non-NULL reference (NULL references are never checked). */
function isReference(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/**
 * In-memory driver for testing and development when no database is available.
 * Stores data in plain JavaScript Maps.
 *
 * FOREIGN KEY constraints declared in the DDL passed to {@link exec} are
 * enforced like SQLite enforces them (no ON DELETE action, i.e. restrict): an
 * insert or update must reference an existing row, and a referenced row can be
 * neither deleted nor have its referenced column changed. Violations throw an
 * error carrying the emulated provider's FK error code.
 */
export class InMemoryDriver implements DatabaseDriver {
  readonly provider: DatabaseProvider;
  private tables = new Map<string, Row[]>();
  private foreignKeys: ForeignKey[] = [];
  private connected = false;
  private autoId = 0;

  constructor(provider: DatabaseProvider = 'sqlite') {
    this.provider = provider;
  }

  async connect(): Promise<void> {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.tables.clear();
    this.foreignKeys = [];
    this.connected = false;
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const trimmed = sql.trim().toUpperCase();
    const tableName = this.extractTableName(sql);
    if (!tableName) {
      return { rows: [], rowCount: 0 };
    }

    if (!this.tables.has(tableName)) {
      this.tables.set(tableName, []);
    }

    if (trimmed.startsWith('SELECT')) {
      return this.handleSelect(tableName, sql, params);
    } else if (trimmed.startsWith('INSERT')) {
      return this.handleInsert(tableName, sql, params);
    } else if (trimmed.startsWith('UPDATE')) {
      return this.handleUpdate(tableName, sql, params);
    } else if (trimmed.startsWith('DELETE')) {
      return this.handleDelete(tableName, sql, params);
    }

    throw new Error(`InMemoryDriver cannot interpret SQL: ${sql.trim()}`);
  }

  async exec(sql: string): Promise<void> {
    // Parse CREATE TABLE statements to initialize table storage
    const createMatches = sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?/gi);
    for (const match of createMatches) {
      const name = match[1];
      if (name !== undefined && !this.tables.has(name)) {
        this.tables.set(name, []);
      }
    }
    for (const fk of parseForeignKeys(sql)) {
      const known = this.foreignKeys.some((k) =>
        k.table === fk.table && k.column === fk.column && k.refTable === fk.refTable && k.refColumn === fk.refColumn);
      if (!known) this.foreignKeys.push(fk);
    }
  }

  /**
   * Throws unless every non-NULL reference `row` (of `tableName`) holds exists.
   * `pending` overrides the stored rows of a table (rows as they will be after the write).
   */
  private assertReferencesExist(tableName: string, row: Row, pending?: { table: string; rows: Row[] }): void {
    for (const fk of this.foreignKeys) {
      if (fk.table !== tableName || !isReference(row[fk.column])) continue;
      const parents = pending?.table === fk.refTable ? pending.rows : this.tables.get(fk.refTable);
      // A referenced table the driver has never seen cannot be checked (SQLite would fail on it).
      if (parents === undefined) continue;
      if (!parents.some((parent) => parent[fk.refColumn] === row[fk.column])) {
        throw foreignKeyError(this.provider, false);
      }
    }
  }

  /**
   * Throws if a row of another (or the same) table still references a value of
   * `tableName` that is absent from `remaining` (the table's rows after the write;
   * a self-referencing table is checked against `remaining` itself).
   */
  private assertNotReferenced(tableName: string, before: Row[], remaining: Row[]): void {
    for (const fk of this.foreignKeys) {
      if (fk.refTable !== tableName) continue;
      const kept = new Set(remaining.map((row) => row[fk.refColumn]));
      const removed = new Set(before.map((row) => row[fk.refColumn]).filter((value) => !kept.has(value)));
      if (removed.size === 0) continue;
      const children = fk.table === tableName ? remaining : (this.tables.get(fk.table) ?? []);
      if (children.some((child) => isReference(child[fk.column]) && removed.has(child[fk.column]))) {
        throw foreignKeyError(this.provider, true);
      }
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  private extractTableName(sql: string): string | null {
    // Match table name from various SQL patterns
    const patterns = [
      /FROM\s+["`]?(\w+)["`]?/i,
      /INTO\s+["`]?(\w+)["`]?/i,
      /UPDATE\s+["`]?(\w+)["`]?/i,
      /DELETE\s+FROM\s+["`]?(\w+)["`]?/i,
    ];
    for (const pattern of patterns) {
      const match = sql.match(pattern);
      if (match?.[1] !== undefined) return match[1];
    }
    return null;
  }

  private resolveParam(_sql: string, params: unknown[], placeholder: string): unknown {
    const match = placeholder.match(/\$(\d+)/);
    if (match?.[1] !== undefined) {
      return params[parseInt(match[1], 10) - 1];
    }
    return undefined;
  }

  /**
   * Resolves a `$N` placeholder or integer literal used by LIMIT/OFFSET.
   */
  private resolveCount(sql: string, params: unknown[], token: string, clause: string): number {
    const raw = token.startsWith('$') ? this.resolveParam(sql, params, token) : parseInt(token, 10);
    const value = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new Error(`InMemoryDriver: ${clause} must be a non-negative integer, got ${String(raw)}`);
    }
    return value;
  }

  /**
   * Builds a row predicate from a WHERE body of AND-ed `"col" = $N` conditions.
   * A missing WHERE body matches every row.
   *
   * @throws Error if a condition is not a plain equality against a placeholder
   */
  private wherePredicate(whereClause: string | undefined, sql: string, params: unknown[]): (row: Row) => boolean {
    if (whereClause === undefined) return () => true;
    const conditions = whereClause.split(/\s+AND\s+/i).map((cond) => {
      const condMatch = COLUMN_EQUALS_PARAM.exec(cond);
      if (!condMatch || condMatch[1] === undefined || condMatch[2] === undefined) {
        throw new Error(`InMemoryDriver cannot interpret WHERE condition: ${cond.trim()}`);
      }
      return { field: condMatch[1], value: this.resolveParam(sql, params, condMatch[2]) };
    });
    return (row) => conditions.every(({ field, value }) => row[field] === value);
  }

  /**
   * Parses a SELECT column list into column names, or `null` for `*`.
   *
   * @throws Error if an entry is not a plain (optionally quoted) column name
   */
  private parseColumns(list: string): string[] | null {
    if (list.trim() === '*') return null;
    return list.split(',').map((entry) => {
      const colMatch = /^\s*["`]?(\w+)["`]?\s*$/.exec(entry);
      if (colMatch?.[1] === undefined) {
        throw new Error(`InMemoryDriver cannot interpret SELECT column: ${entry.trim()}`);
      }
      return colMatch[1];
    });
  }

  private handleSelect(tableName: string, sql: string, params: unknown[]): QueryResult {
    const parsed = SELECT_PATTERN.exec(sql);
    if (!parsed || parsed[1] === undefined) {
      throw new Error(
        `InMemoryDriver cannot interpret SQL: ${sql.trim()}. ` +
          'Supported: SELECT * | "col", ... FROM <table> [WHERE "col" = $N [AND ...]] ' +
          '[ORDER BY "col" [ASC|DESC]] [LIMIT n] [OFFSET n]',
      );
    }
    const [, columnList, whereClause, orderColumn, orderDirection, limitToken, offsetToken] = parsed;
    const columns = this.parseColumns(columnList);

    let rows = (this.tables.get(tableName) ?? []).filter(this.wherePredicate(whereClause, sql, params));

    if (orderColumn !== undefined) {
      const sign = orderDirection?.toUpperCase() === 'DESC' ? -1 : 1;
      rows.sort((a, b) => sign * compareSqlValues(a[orderColumn], b[orderColumn]));
    }

    const offset = offsetToken === undefined ? 0 : this.resolveCount(sql, params, offsetToken, 'OFFSET');
    const limit = limitToken === undefined ? undefined : this.resolveCount(sql, params, limitToken, 'LIMIT');
    rows = rows.slice(offset, limit === undefined ? undefined : offset + limit);

    const projected = rows.map((row): Row => {
      if (columns === null) return { ...row };
      const out: Row = {};
      for (const column of columns) out[column] = row[column] ?? null;
      return out;
    });
    return { rows: projected, rowCount: projected.length };
  }

  private handleInsert(tableName: string, sql: string, params: unknown[]): QueryResult {
    const table = this.tables.get(tableName) ?? [];

    // Parse column names
    const colMatch = sql.match(/\(([^)]+)\)\s*VALUES/i);
    // Without a column list the values cannot be mapped to columns: refuse, like
    // the other clauses this driver cannot interpret (it used to insert nothing).
    if (colMatch?.[1] === undefined) throw new Error(`InMemoryDriver cannot interpret SQL: ${sql.trim()}`);

    const columns = colMatch[1].split(',').map(c => c.trim().replace(/["`]/g, ''));
    const row: Row = {};
    columns.forEach((column, i) => {
      row[column] = params[i];
    });

    // Auto-generate id if not provided
    if (!row.id) {
      row.id = `mem_${++this.autoId}_${Date.now()}`;
    }

    // Auto-generate timestamps
    if (!row.created_at) {
      row.created_at = new Date().toISOString();
    }
    if (!row.updated_at) {
      row.updated_at = new Date().toISOString();
    }

    // A self-reference may point at the row being inserted.
    this.assertReferencesExist(tableName, row, { table: tableName, rows: [...table, row] });
    table.push(row);
    this.tables.set(tableName, table);

    return { rows: [{ ...row }], rowCount: 1 };
  }

  private handleUpdate(tableName: string, sql: string, params: unknown[]): QueryResult {
    const table = this.tables.get(tableName) ?? [];
    const parsed = UPDATE_PATTERN.exec(sql);
    if (parsed?.[1] === undefined) {
      throw new Error(
        `InMemoryDriver cannot interpret SQL: ${sql.trim()}. ` +
          'Supported: UPDATE <table> SET "col" = $N, ... [WHERE "col" = $N [AND ...]] [RETURNING *]',
      );
    }

    const updates: Record<string, unknown> = {};
    for (const clause of parsed[1].split(',')) {
      const clauseMatch = COLUMN_EQUALS_PARAM.exec(clause);
      if (!clauseMatch || clauseMatch[1] === undefined || clauseMatch[2] === undefined) {
        throw new Error(`InMemoryDriver cannot interpret SET clause: ${clause.trim()}`);
      }
      updates[clauseMatch[1]] = this.resolveParam(sql, params, clauseMatch[2]);
    }

    const matches = this.wherePredicate(parsed[2], sql, params);
    // Compute the table as it will be, check constraints, then commit (a rejected update changes nothing).
    const next = table.map((row) => (matches(row) ? { ...row, ...updates } : row));
    for (const [i, row] of next.entries()) {
      if (row !== table[i]) this.assertReferencesExist(tableName, row, { table: tableName, rows: next });
    }
    this.assertNotReferenced(tableName, table, next);

    const updatedRows: Row[] = [];
    for (const row of table) {
      if (matches(row)) {
        Object.assign(row, updates);
        row.updated_at = new Date().toISOString();
        updatedRows.push({ ...row });
      }
    }

    return { rows: updatedRows, rowCount: updatedRows.length };
  }

  private handleDelete(tableName: string, sql: string, params: unknown[]): QueryResult {
    const table = this.tables.get(tableName) ?? [];
    const parsed = DELETE_PATTERN.exec(sql);
    if (!parsed) {
      throw new Error(
        `InMemoryDriver cannot interpret SQL: ${sql.trim()}. ` +
          'Supported: DELETE FROM <table> [WHERE "col" = $N [AND ...]]',
      );
    }

    const matches = this.wherePredicate(parsed[1], sql, params);
    const remaining = table.filter((row) => !matches(row));
    this.assertNotReferenced(tableName, table, remaining);
    this.tables.set(tableName, remaining);

    return { rows: [], rowCount: table.length - remaining.length };
  }
}

// ─── Factory ─────────────────────────────────────────────────────────

/**
 * Creates a database driver for the given provider and connection string.
 *
 * @param provider - The database provider
 * @param connectionString - The connection string or file path
 * @returns A new DatabaseDriver instance
 */
export function createDriver(provider: DatabaseProvider, connectionString: string): DatabaseDriver {
  switch (provider) {
    case 'postgresql':
      return new PostgresDriver(connectionString);
    case 'mysql':
      return new MysqlDriver(connectionString);
    case 'sqlite':
      return new SqliteDriver(connectionString);
    default:
      throw new Error(`Unsupported database provider: ${provider}`);
  }
}

/**
 * Creates an in-memory driver for testing.
 *
 * @param provider - The database provider to emulate
 * @returns A new InMemoryDriver instance
 */
export function createInMemoryDriver(provider: DatabaseProvider = 'sqlite'): DatabaseDriver {
  return new InMemoryDriver(provider);
}
