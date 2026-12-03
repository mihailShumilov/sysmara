/**
 * @module database
 * Public API for the database adapter layer. Re-exports adapter interfaces,
 * configuration types, the adapter registry, and shared database types.
 */

export type {
  DatabaseProvider,
  AdapterName,
  DatabaseAdapterConfig,
  DatabaseAdapter,
} from './adapter.js';

export {
  registerAdapter,
  getAdapter,
  listAdapters,
} from './registry.js';

export type {
  ColumnType,
  ConstraintType,
  ConstraintDefinition,
  ColumnDefinition,
  TableDefinition,
  IndexDefinition,
  MigrationAction,
  MigrationStep,
  DatabaseStatus,
} from './types.js';

export { prismaAdapter, drizzleAdapter, typeormAdapter, sysmaraOrmAdapter } from './adapters/index.js';
export {
  SysmaraORM,
  SysmaraRepository,
  CapabilityQueryBuilder,
  normalizeOrderDirection,
  OperationLog,
  DEFAULT_OPERATION_LOG_MAX_ENTRIES,
  MigrationEngine,
  generateSysmaraSchema,
  createSysmaraOrmAdapter,
  createDriver,
  createInMemoryDriver,
  resolveSqliteConnection,
} from './adapters/index.js';
export type {
  OperationLogEntry,
  OperationLogOptions,
  SysmaraORMOptions,
  BuiltQuery,
  QueryOperation,
  OrderDirection,
  SysmaraMigrationStep,
  MigrationPlan,
  DatabaseDriver,
  QueryResult,
  Row,
} from './adapters/index.js';
