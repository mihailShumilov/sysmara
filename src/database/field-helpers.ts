/**
 * @module database/field-helpers
 * Field-constraint and foreign-key helpers shared by every database adapter
 * (Prisma, Drizzle, TypeORM, SysMARA ORM), so the adapters agree on which
 * fields are unique, which carry enum values, and which reference another
 * entity.
 */

import type { EntityField } from '../types/index.js';

/**
 * Checks whether a field has a "unique" constraint.
 *
 * @param field - The entity field to inspect
 * @returns True if the field has a unique constraint
 */
export function isUnique(field: EntityField): boolean {
  return field.constraints?.some((c) => c.type === 'unique') ?? false;
}

/**
 * Returns the allowed values of a field's `enum` constraint, if it has one.
 *
 * @param field - The entity field to inspect
 * @returns The enum values, or undefined when absent or empty
 */
export function enumValues(field: EntityField): string[] | undefined {
  const c = field.constraints?.find((x) => x.type === 'enum');
  return c && Array.isArray(c.value) && c.value.length > 0 ? c.value : undefined;
}

/**
 * Returns the referenced entity name for an `<entity>_id` field, if that
 * entity is declared.
 *
 * @param field - The field to inspect
 * @param entityNames - All declared entity names
 * @returns The referenced entity name, or undefined
 */
export function referencedEntity(field: Pick<EntityField, 'name'>, entityNames: ReadonlySet<string>): string | undefined {
  if (!field.name.endsWith('_id')) return undefined;
  const ref = field.name.slice(0, -'_id'.length);
  return entityNames.has(ref) ? ref : undefined;
}
