/**
 * @module database/adapters
 * Re-exports all database adapter implementations and registers them
 * in the adapter registry on module load.
 */

import { registerAdapter } from '../registry.js';
import { prismaAdapter } from './prisma.js';
import { drizzleAdapter } from './drizzle.js';
import { typeormAdapter } from './typeorm.js';
import { sysmaraOrmAdapter } from './sysmara-orm/index.js';

export { prismaAdapter } from './prisma.js';
export { drizzleAdapter } from './drizzle.js';
export { typeormAdapter } from './typeorm.js';
export { sysmaraOrmAdapter } from './sysmara-orm/index.js';
export {
  SysmaraORM,
  SysmaraRepository,
  CapabilityQueryBuilder,
  normalizeOrderDirection,
  OperationLog,
  DEFAULT_OPERATION_LOG_MAX_ENTRIES,
  MigrationEngine,
  generateSchema as generateSysmaraSchema,
  createSysmaraOrmAdapter,
  createDriver,
  createInMemoryDriver,
  resolveSqliteConnection,
} from './sysmara-orm/index.js';
export type {
  OperationLogEntry,
  OperationLogOptions,
  SysmaraORMOptions,
  BuiltQuery,
  QueryOperation,
  OrderDirection,
  MigrationStep as SysmaraMigrationStep,
  MigrationPlan,
  DatabaseDriver,
  QueryResult,
  Row,
} from './sysmara-orm/index.js';

// Auto-register all adapters
registerAdapter(prismaAdapter);
registerAdapter(drizzleAdapter);
registerAdapter(typeormAdapter);
registerAdapter(sysmaraOrmAdapter);
