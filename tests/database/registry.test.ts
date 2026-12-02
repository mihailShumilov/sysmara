import { describe, it, expect } from 'vitest';
import { getAdapter, listAdapters, registerAdapter } from '../../src/database/registry.js';
import {
  prismaAdapter,
  drizzleAdapter,
  typeormAdapter,
  sysmaraOrmAdapter,
} from '../../src/database/adapters/index.js';
import type { AdapterName, DatabaseAdapter } from '../../src/database/adapter.js';

describe('database adapter registry', () => {
  it('registers the built-in adapters when the adapters module loads', () => {
    expect(listAdapters()).toEqual(expect.arrayContaining(['prisma', 'drizzle', 'typeorm', 'sysmara-orm']));
  });

  it.each<[AdapterName, DatabaseAdapter]>([
    ['prisma', prismaAdapter],
    ['drizzle', drizzleAdapter],
    ['typeorm', typeormAdapter],
    ['sysmara-orm', sysmaraOrmAdapter],
  ])('getAdapter(%s) returns the registered adapter', (name, adapter) => {
    expect(getAdapter(name)).toBe(adapter);
  });

  it('returns undefined for an unknown adapter', () => {
    expect(getAdapter('sequelize' as AdapterName)).toBeUndefined();
  });

  it('re-registering a name replaces the previous adapter', () => {
    const replacement: DatabaseAdapter = { ...prismaAdapter };
    try {
      registerAdapter(replacement);
      expect(getAdapter('prisma')).toBe(replacement);
      expect(listAdapters().filter((n) => n === 'prisma')).toHaveLength(1);
    } finally {
      registerAdapter(prismaAdapter);
    }
  });
});
