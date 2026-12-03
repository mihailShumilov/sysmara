/**
 * @module database/adapters/sysmara-orm/repository
 * Typed repository for SysMARA entities. Each repository is scoped to a
 * single entity and a capability, ensuring all data access is within
 * declared capability boundaries.
 *
 * Operations are logged to the operation log for AI-readable audit trails.
 */

import { randomUUID } from 'node:crypto';
import type { CapabilitySpec, SystemSpecs, EntitySpec } from '../../../types/index.js';
import { CapabilityQueryBuilder } from './query-builder.js';
import type { OrderDirection } from './query-builder.js';
import { OperationLog } from './operation-log.js';
import type { OperationLogEntry } from './operation-log.js';
import type { DatabaseDriver } from './driver.js';
import { NotFoundError } from '../../../runtime/errors.js';

/**
 * A typed repository scoped to a single entity within a capability's boundaries.
 * All operations are validated against the capability contract and logged
 * to the machine-readable operation log.
 *
 * @typeParam T - The entity type this repository operates on
 */
export class SysmaraRepository<T> {
  /** The resolved entity specification. */
  private entity: EntitySpec;

  /** The query builder for generating parameterized SQL. */
  private queryBuilder: CapabilityQueryBuilder;

  /** Capability invariants that apply to this entity, resolved once per repository. */
  private invariantsChecked: readonly string[];

  /**
   * Creates a new SysmaraRepository.
   *
   * @param entityName - The entity name this repository manages
   * @param capability - The capability authorizing data access
   * @param specs - The complete system specifications
   * @param operationLog - The shared operation log for recording operations
   * @param driver - The database driver for executing queries
   * @param invariantsChecked - Optional precomputed result of
   *   {@link resolveInvariantsChecked} for this entity and capability
   */
  constructor(
    private entityName: string,
    private capability: CapabilitySpec,
    specs: SystemSpecs,
    private operationLog: OperationLog,
    private driver: DatabaseDriver,
    invariantsChecked?: readonly string[],
  ) {
    const found = specs.entities.find((e) => e.name === entityName);
    if (!found) {
      throw new Error(`Entity "${entityName}" not found in system specs.`);
    }
    this.entity = found;
    this.queryBuilder = new CapabilityQueryBuilder(specs);
    this.invariantsChecked = invariantsChecked ?? resolveInvariantsChecked(specs, capability, entityName);
  }

  /**
   * Finds a single entity record by its ID.
   *
   * @param id - The record ID to find
   * @returns The found record or null
   */
  async findById(id: string): Promise<T | null> {
    const query = this.queryBuilder.selectById(this.capability, this.entityName, id);
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);
    const result = (qr.rows[0] as T | undefined) ?? null;

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, result ? 1 : 0);
    return result;
  }

  /**
   * Finds a single entity record matching the given filters.
   *
   * @param filters - Partial entity fields to match
   * @returns The first matching record or null
   */
  async findOne(filters: Partial<T>): Promise<T | null> {
    const query = this.queryBuilder.select(this.capability, this.entityName, {
      where: filters as Record<string, unknown>,
      limit: 1,
    });
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);
    const result = (qr.rows[0] as T | undefined) ?? null;

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, result ? 1 : 0);
    return result;
  }

  /**
   * Finds all entity records matching the given filters.
   *
   * @param filters - Optional partial entity fields to match
   * @returns An array of matching records
   */
  async findMany(
    filters?: Partial<T>,
    options?: { limit?: number; offset?: number; orderBy?: string; orderDir?: OrderDirection | Lowercase<OrderDirection> },
  ): Promise<T[]> {
    const query = this.queryBuilder.select(this.capability, this.entityName, {
      where: filters as Record<string, unknown> | undefined,
      limit: options?.limit,
      offset: options?.offset,
      orderBy: options?.orderBy,
      orderDir: options?.orderDir,
    });
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);
    const results = qr.rows as T[];

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, results.length);
    return results;
  }

  /**
   * Creates a new entity record.
   *
   * When the entity's `id` is a `string`/`uuid` field and `data` has none,
   * the id is generated here with `crypto.randomUUID()` instead of relying on
   * the column default, so every provider returns the stored row with its id
   * (MySQL has no `RETURNING` and reports `insertId: 0` for `UUID()` defaults).
   *
   * @param data - The fields to set on the new record
   * @returns The created record
   */
  async create(data: Partial<T>): Promise<T> {
    const row: Record<string, unknown> = { ...(data as Record<string, unknown>) };
    if ((row.id === undefined || row.id === null) && this.generatesId) {
      row.id = randomUUID();
    }
    const query = this.queryBuilder.insert(this.capability, this.entityName, row);
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);
    const result = (qr.rows[0] as T | undefined) ?? (row as T);

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, 1);
    return result;
  }

  /**
   * Updates an existing entity record by ID.
   *
   * @param id - The record ID to update
   * @param data - The fields to update
   * @returns The updated record
   * @throws NotFoundError (HTTP 404) if no record with the given ID exists
   */
  async update(id: string, data: Partial<T>): Promise<T> {
    const query = this.queryBuilder.update(
      this.capability,
      this.entityName,
      id,
      data as Record<string, unknown>,
    );
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);
    const result = qr.rows[0] as T | undefined;

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, result ? 1 : 0);
    if (result === undefined) {
      throw new NotFoundError(`${this.entityName} "${id}" not found`);
    }
    return result;
  }

  /**
   * Deletes an entity record by ID.
   *
   * @param id - The record ID to delete
   * @throws NotFoundError (HTTP 404) if no record with the given ID exists
   */
  async delete(id: string): Promise<void> {
    const query = this.queryBuilder.delete(this.capability, this.entityName, id);
    const start = Date.now();

    const qr = await this.driver.query(query.sql, query.params);

    this.logOperation(query.operation, query.affected_fields, query.sql, Date.now() - start, qr.rowCount);
    if (qr.rowCount === 0) {
      throw new NotFoundError(`${this.entityName} "${id}" not found`);
    }
  }

  /** Whether {@link create} fills an absent `id` (string/uuid id fields only). */
  private get generatesId(): boolean {
    const idField = this.entity.fields.find((f) => f.name === 'id');
    const type = idField?.type.toLowerCase();
    return type === 'string' || type === 'uuid';
  }

  /**
   * Returns the entity specification this repository operates on.
   *
   * @returns The EntitySpec for the managed entity
   */
  getEntitySpec(): EntitySpec {
    return this.entity;
  }

  /**
   * Records an operation to the machine-readable log.
   *
   * @param operation - The SQL operation type
   * @param affectedFields - Fields involved in the operation
   * @param sqlTemplate - The parameterized SQL template
   * @param durationMs - Operation duration in milliseconds
   * @param affectedRows - Number of affected rows
   */
  private logOperation(
    operation: OperationLogEntry['operation'],
    affectedFields: string[],
    sqlTemplate: string,
    durationMs: number,
    affectedRows: number,
  ): void {
    this.operationLog.record({
      capability: this.capability.name,
      entity: this.entityName,
      operation,
      invariants_checked: [...this.invariantsChecked],
      affected_fields: affectedFields,
      duration_ms: durationMs,
      affected_rows: affectedRows,
      sql_template: sqlTemplate,
    });
  }
}

/**
 * Returns the capability's invariant names, in declaration order, whose
 * invariant spec targets `entityName`. Names without a matching invariant spec
 * are dropped; when several specs share a name, the first one decides.
 *
 * @param specs - The complete system specifications
 * @param capability - The capability whose invariants are listed
 * @param entityName - The entity the repository operates on
 * @returns The invariant names recorded as checked in the operation log
 */
export function resolveInvariantsChecked(
  specs: SystemSpecs,
  capability: CapabilitySpec,
  entityName: string,
): string[] {
  return capability.invariants.filter((invName) => {
    const inv = specs.invariants.find((i) => i.name === invName);
    return inv?.entity === entityName;
  });
}
