/**
 * @module database/adapters/sysmara-orm/operation-log
 * Machine-readable operation log for AI consumption.
 * Every database operation executed through the SysMARA ORM is recorded
 * as a structured JSON entry, enabling AI agents to audit, debug, and
 * reason about system behavior.
 */

/**
 * A single entry in the machine-readable operation log.
 * Each entry captures the full context of a database operation,
 * including which capability triggered it, what invariants were checked,
 * and the parameterized SQL template (never raw values).
 *
 * @property id - Unique identifier for this log entry
 * @property capability - The capability name that triggered this operation
 * @property entity - The entity name this operation targets
 * @property operation - The SQL operation type performed
 * @property invariants_checked - Invariant names validated before execution
 * @property affected_fields - Field names read or written by the operation
 * @property timestamp - ISO 8601 timestamp of the operation
 * @property duration_ms - Execution duration in milliseconds
 * @property affected_rows - Number of rows affected by the operation
 * @property sql_template - Parameterized SQL template (no raw values)
 */
export interface OperationLogEntry {
  id: string;
  capability: string;
  entity: string;
  operation: 'select' | 'insert' | 'update' | 'delete';
  invariants_checked: string[];
  affected_fields: string[];
  timestamp: string;
  duration_ms: number;
  affected_rows: number;
  sql_template: string;
}

/** Default maximum number of entries retained by an {@link OperationLog}. */
export const DEFAULT_OPERATION_LOG_MAX_ENTRIES = 1000;

/**
 * Options for constructing an {@link OperationLog}.
 *
 * @property maxEntries - Maximum entries retained; once full, the oldest entry is
 *   dropped for each new one. Defaults to {@link DEFAULT_OPERATION_LOG_MAX_ENTRIES}.
 *   Pass `Infinity` for an unbounded log.
 */
export interface OperationLogOptions {
  maxEntries?: number;
}

/**
 * Machine-readable operation log that records all database operations
 * performed through the SysMARA ORM. Designed for AI agent consumption —
 * every entry is structured JSON with deterministic field ordering.
 *
 * Memory is bounded: the log is a ring buffer holding at most `maxEntries`
 * entries, dropping the oldest first.
 */
export class OperationLog {
  /** Maximum number of entries retained. */
  public readonly maxEntries: number;

  /** Ring buffer storage; once full, `head` points at the oldest entry. */
  private entries: OperationLogEntry[] = [];

  /** Index of the oldest entry once the buffer is full. */
  private head = 0;

  /** Number of entries evicted since creation or the last {@link clear}. */
  private dropped = 0;

  /** Auto-incrementing counter for generating unique entry IDs. */
  private counter = 0;

  /**
   * Creates a new OperationLog.
   *
   * @param options - Capacity options
   * @throws RangeError if `maxEntries` is not a positive integer or `Infinity`
   */
  constructor(options: OperationLogOptions = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_OPERATION_LOG_MAX_ENTRIES;
    if (maxEntries !== Number.POSITIVE_INFINITY && !(Number.isSafeInteger(maxEntries) && maxEntries > 0)) {
      throw new RangeError(`OperationLog maxEntries must be a positive integer or Infinity, got ${maxEntries}`);
    }
    this.maxEntries = maxEntries;
  }

  /**
   * Records a new operation in the log, evicting the oldest entry if the log is full.
   *
   * @param entry - Partial entry; `id` and `timestamp` are auto-generated if omitted
   * @returns The complete log entry with all fields populated
   */
  record(entry: Omit<OperationLogEntry, 'id' | 'timestamp'>): OperationLogEntry {
    const full: OperationLogEntry = {
      id: `op_${++this.counter}_${Date.now()}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    if (this.entries.length < this.maxEntries) {
      this.entries.push(full);
    } else {
      this.entries[this.head] = full;
      this.head = (this.head + 1) % this.entries.length;
      this.dropped++;
    }
    return full;
  }

  /**
   * Returns all retained log entries in chronological order.
   *
   * @returns A copy of the log entries array
   */
  getAll(): OperationLogEntry[] {
    if (this.head === 0) return [...this.entries];
    return [...this.entries.slice(this.head), ...this.entries.slice(0, this.head)];
  }

  /**
   * Returns log entries filtered by capability name.
   *
   * @param capability - The capability name to filter by
   * @returns Matching log entries
   */
  getByCapability(capability: string): OperationLogEntry[] {
    return this.getAll().filter((e) => e.capability === capability);
  }

  /**
   * Returns log entries filtered by entity name.
   *
   * @param entity - The entity name to filter by
   * @returns Matching log entries
   */
  getByEntity(entity: string): OperationLogEntry[] {
    return this.getAll().filter((e) => e.entity === entity);
  }

  /**
   * Returns log entries filtered by operation type.
   *
   * @param operation - The operation type to filter by
   * @returns Matching log entries
   */
  getByOperation(operation: OperationLogEntry['operation']): OperationLogEntry[] {
    return this.getAll().filter((e) => e.operation === operation);
  }

  /**
   * Returns the number of retained operations (at most {@link maxEntries}).
   *
   * @returns The entry count
   */
  size(): number {
    return this.entries.length;
  }

  /**
   * Returns how many entries were evicted to respect {@link maxEntries}.
   *
   * @returns The evicted entry count
   */
  getDroppedCount(): number {
    return this.dropped;
  }

  /**
   * Clears all recorded log entries.
   */
  clear(): void {
    this.entries = [];
    this.head = 0;
    this.dropped = 0;
    this.counter = 0;
  }
}
