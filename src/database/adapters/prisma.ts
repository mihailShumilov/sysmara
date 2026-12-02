/**
 * @module database/adapters/prisma
 * Prisma adapter for the SysMARA database layer.
 * Converts entity specifications into Prisma schema files,
 * migration placeholders, and typed repository classes.
 */

import type { DatabaseAdapter, DatabaseProvider } from '../adapter.js';
import type { GeneratedFile } from '../../compiler/capability-compiler.js';
import type { SystemSpecs, EntitySpec, EntityField, CapabilitySpec } from '../../types/index.js';

/**
 * Converts a snake_case or kebab-case name to PascalCase for Prisma model names.
 *
 * @param name - The input name (e.g., "user", "billing_cycle")
 * @returns PascalCase string (e.g., "User", "BillingCycle")
 */
function toPascalCase(name: string): string {
  return name
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * Converts a snake_case or kebab-case name to camelCase.
 *
 * @param name - The input name
 * @returns camelCase string
 */
function toCamelCase(name: string): string {
  const pascal = toPascalCase(name);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/**
 * Maps a SysMARA field type to a Prisma scalar type.
 *
 * @param field - The entity field to map
 * @returns The Prisma type string
 */
function mapPrismaType(field: EntityField): string {
  switch (field.type.toLowerCase()) {
    case 'string':
      return 'String';
    case 'number':
    case 'integer':
      return 'Int';
    case 'float':
    case 'decimal':
      return 'Float';
    case 'boolean':
    case 'bool':
      return 'Boolean';
    case 'date':
    case 'datetime':
    case 'timestamp':
      return 'DateTime';
    case 'json':
      return 'Json';
    default:
      return 'String';
  }
}

/**
 * Checks whether a field has a "unique" constraint.
 *
 * @param field - The entity field to inspect
 * @returns True if the field has a unique constraint
 */
function isUnique(field: EntityField): boolean {
  return field.constraints?.some((c) => c.type === 'unique') ?? false;
}

/**
 * Returns the allowed values of a field's `enum` constraint, if it has one.
 *
 * @param field - The entity field to inspect
 * @returns The enum values, or undefined
 */
function enumValues(field: EntityField): string[] | undefined {
  const c = field.constraints?.find((x) => x.type === 'enum');
  return c && Array.isArray(c.value) && c.value.length > 0 ? c.value : undefined;
}

/**
 * A Prisma enum derived from a field's `enum` constraint.
 *
 * @property name - The Prisma enum type name
 * @property values - The allowed database values
 */
interface PrismaEnum {
  name: string;
  values: string[];
}

/**
 * Collects a Prisma enum for every field with an `enum` constraint, keyed by
 * `<entity>.<field>`. Enum names are `<Model><Field>`, suffixed with `Enum` when
 * that would clash with a model name.
 *
 * @param allEntities - All entities in the schema
 * @returns The enums keyed by `<entity>.<field>`
 */
function collectEnums(allEntities: EntitySpec[]): Map<string, PrismaEnum> {
  const modelNames = new Set(allEntities.map((e) => toPascalCase(e.name)));
  const enums = new Map<string, PrismaEnum>();
  for (const entity of allEntities) {
    for (const field of entity.fields) {
      const values = enumValues(field);
      if (!values) continue;
      let name = `${toPascalCase(entity.name)}${toPascalCase(field.name)}`;
      if (modelNames.has(name)) name = `${name}Enum`;
      enums.set(`${entity.name}.${field.name}`, { name, values });
    }
  }
  return enums;
}

/**
 * Renders a Prisma enum block. Values that are not valid Prisma identifiers
 * get a sanitized name plus `@map("<value>")` so the database keeps the
 * declared value.
 *
 * @param prismaEnum - The enum to render
 * @returns The `enum Name { ... }` block
 */
function renderPrismaEnum(prismaEnum: PrismaEnum): string {
  const used = new Set<string>();
  const lines = prismaEnum.values.map((value) => {
    let ident = value.replace(/[^A-Za-z0-9_]/g, '_');
    if (!/^[A-Za-z]/.test(ident)) ident = `v_${ident}`;
    while (used.has(ident)) ident = `${ident}_`;
    used.add(ident);
    return ident === value ? `  ${ident}` : `  ${ident}  @map(${JSON.stringify(value)})`;
  });
  return `enum ${prismaEnum.name} {\n${lines.join('\n')}\n}`;
}

/**
 * Pluralizes an English noun well enough for relation field names.
 *
 * @param word - The singular word (camelCase)
 * @returns The plural form
 */
function pluralize(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

/**
 * A foreign-key relation derived from an `<entity>_id` field.
 *
 * @property from - The entity declaring the `<entity>_id` field
 * @property field - The foreign-key field
 * @property to - The referenced entity name
 */
interface PrismaRelation {
  from: EntitySpec;
  field: EntityField;
  to: string;
}

/**
 * Collects every `<entity>_id` relation between declared entities.
 *
 * @param allEntities - All entities in the schema
 * @returns The relations in declaration order
 */
function collectRelations(allEntities: EntitySpec[]): PrismaRelation[] {
  const entityNames = new Set(allEntities.map((e) => e.name));
  const relations: PrismaRelation[] = [];
  for (const entity of allEntities) {
    for (const field of entity.fields) {
      const to = field.name.replace(/_id$/, '');
      if (field.name.endsWith('_id') && entityNames.has(to)) {
        relations.push({ from: entity, field, to });
      }
    }
  }
  return relations;
}

/**
 * Returns the relation name used to disambiguate a relation, or undefined
 * when Prisma can pair both sides on its own. Self-relations always need one.
 *
 * @param relation - The relation
 * @returns The relation name, if any
 */
function relationName(relation: PrismaRelation): string | undefined {
  return relation.from.name === relation.to
    ? `${toPascalCase(relation.from.name)}${toPascalCase(relation.field.name)}`
    : undefined;
}

/**
 * Generates a Prisma model block for a single entity.
 *
 * @param entity - The entity specification
 * @param allEntities - All entities for resolving references
 * @param enums - Enums keyed by `<entity>.<field>`; matching fields use the enum type
 * @returns The Prisma model string
 */
function generatePrismaModel(
  entity: EntitySpec,
  allEntities: EntitySpec[],
  enums: Map<string, PrismaEnum> = new Map(),
): string {
  const modelName = toPascalCase(entity.name);
  const relations = collectRelations(allEntities);
  const lines: string[] = [];
  const usedNames = new Set(entity.fields.map((f) => toCamelCase(f.name)));

  lines.push(`model ${modelName} {`);

  for (const field of entity.fields) {
    const parts: string[] = [];
    const fieldName = toCamelCase(field.name);

    // Check if this field references another entity (e.g., owner_id → owner)
    const relation = relations.find((r) => r.from === entity && r.field === field);

    if (field.name === 'id') {
      parts.push(`  ${fieldName}`);
      parts.push('String');
      parts.push('@id @default(uuid())');
    } else if (field.name === 'created_at') {
      parts.push(`  ${fieldName}`);
      parts.push('DateTime');
      parts.push('@default(now())');
    } else if (field.name === 'updated_at') {
      parts.push(`  ${fieldName}`);
      parts.push('DateTime');
      parts.push('@updatedAt');
    } else {
      parts.push(`  ${fieldName}`);
      const prismaType = enums.get(`${entity.name}.${field.name}`)?.name ?? mapPrismaType(field);
      const nullable = !field.required ? '?' : '';
      parts.push(`${prismaType}${nullable}`);

      if (isUnique(field)) {
        parts.push('@unique');
      }
    }

    lines.push(parts.join('  '));

    // Add relation field after the foreign key field; its optionality must match the scalar
    if (relation) {
      const relModelName = toPascalCase(relation.to);
      const relFieldName = toCamelCase(relation.to);
      const optional = field.required ? '' : '?';
      const name = relationName(relation);
      const nameArg = name ? `"${name}", ` : '';
      usedNames.add(relFieldName);
      lines.push(`  ${relFieldName}  ${relModelName}${optional}  @relation(${nameArg}fields: [${fieldName}], references: [id])`);
    }
  }

  // Back-relation fields: Prisma requires both sides of every relation
  for (const relation of relations.filter((r) => r.to === entity.name)) {
    const fromModel = toPascalCase(relation.from.name);
    let backName = pluralize(toCamelCase(relation.from.name));
    if (usedNames.has(backName)) {
      backName = `${backName}By${toPascalCase(relation.field.name)}`;
    }
    usedNames.add(backName);
    const name = relationName(relation);
    lines.push(`  ${backName}  ${fromModel}[]${name ? `  @relation("${name}")` : ''}`);
  }

  lines.push('}');
  return lines.join('\n');
}

/**
 * Generates a complete schema.prisma file content from system specs.
 *
 * @param specs - The complete system specifications
 * @param provider - The datasource provider
 * @returns The full schema.prisma content
 */
function generatePrismaSchema(specs: SystemSpecs, provider: DatabaseProvider): string {
  const header = `// ============================================================
// GENERATED BY SYSMARA DATABASE ADAPTER (Prisma)
// DO NOT EDIT — this file will be regenerated
// ============================================================

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "${provider}"
  url      = env("DATABASE_URL")
}
`;

  // Prisma supports native enums on PostgreSQL and MySQL only
  const enums = provider === 'sqlite' ? new Map<string, PrismaEnum>() : collectEnums(specs.entities);
  const blocks = [
    ...specs.entities.map((entity) => generatePrismaModel(entity, specs.entities, enums)),
    ...[...enums.values()].map(renderPrismaEnum),
  ];

  return header + '\n' + blocks.join('\n\n') + '\n';
}

/**
 * Prisma database adapter implementation.
 * Converts SysMARA entity specifications into Prisma schema files,
 * migration placeholders, and typed repository classes.
 */
export const prismaAdapter: DatabaseAdapter = {
  name: 'prisma',

  generateSchema(specs: SystemSpecs, provider: DatabaseProvider = 'postgresql'): GeneratedFile[] {
    const schemaContent = generatePrismaSchema(specs, provider);
    return [
      {
        path: 'prisma/schema.prisma',
        content: schemaContent,
        source: 'database:prisma',
        zone: 'generated',
      },
    ];
  },

  generateMigration(_prev: SystemSpecs, next: SystemSpecs): GeneratedFile[] {
    const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const migrationName = `${timestamp}_sysmara_migration`;
    const entityNames = next.entities.map((e) => toPascalCase(e.name));

    const content = `-- ============================================================
-- GENERATED BY SYSMARA DATABASE ADAPTER (Prisma)
-- Migration: ${migrationName}
-- DO NOT EDIT — this file will be regenerated
-- ============================================================
-- Models: ${entityNames.join(', ')}
--
-- This is a placeholder migration file.
-- Run \`npx prisma migrate dev\` to generate the actual SQL migration.
--
`;

    return [
      {
        path: `prisma/migrations/${migrationName}/migration.sql`,
        content,
        source: 'database:prisma',
        zone: 'generated',
      },
    ];
  },

  generateRepository(capability: CapabilitySpec): GeneratedFile[] {
    // We need specs to resolve entity references, but the interface only passes
    // the capability. Generate a repository with the entity names available.
    const repoContent = generatePrismaRepositoryStandalone(capability);
    return [
      {
        path: `generated/repositories/${capability.name}.repository.ts`,
        content: repoContent,
        source: `capability:${capability.name}`,
        zone: 'generated',
      },
    ];
  },
};

/**
 * Generates a repository file from a capability without full system specs.
 * Uses only the entity names listed in the capability.
 *
 * @param capability - The capability specification
 * @returns The TypeScript repository source
 */
function generatePrismaRepositoryStandalone(capability: CapabilitySpec): string {
  const repoMethods: string[] = [];

  for (const entityName of capability.entities) {
    const pascalName = toPascalCase(entityName);
    const camelName = toCamelCase(entityName);

    repoMethods.push(`
  /** Find a ${entityName} by ID. */
  async find${pascalName}ById(id: string) {
    return this.prisma.${camelName}.findUnique({ where: { id } });
  }

  /** Find all ${entityName} records matching a filter. */
  async findMany${pascalName}(where: Record<string, unknown> = {}) {
    return this.prisma.${camelName}.findMany({ where });
  }

  /** Create a new ${entityName}. */
  async create${pascalName}(data: Record<string, unknown>) {
    return this.prisma.${camelName}.create({ data });
  }

  /** Update a ${entityName} by ID. */
  async update${pascalName}(id: string, data: Record<string, unknown>) {
    return this.prisma.${camelName}.update({ where: { id }, data });
  }

  /** Delete a ${entityName} by ID. */
  async delete${pascalName}(id: string) {
    return this.prisma.${camelName}.delete({ where: { id } });
  }`);
  }

  const capPascal = toPascalCase(capability.name);

  return `// ============================================================
// GENERATED BY SYSMARA DATABASE ADAPTER (Prisma)
// Source: capability:${capability.name}
// Edit Zone: generated
// DO NOT EDIT — this file will be regenerated
// ============================================================

/**
 * Repository for the "${capability.name}" capability.
 * Provides typed data-access methods for: ${capability.entities.join(', ')}.
 */
export class ${capPascal}Repository {
  private prisma: any;

  constructor(prismaClient: any) {
    this.prisma = prismaClient;
  }
${repoMethods.join('\n')}
}
`;
}
