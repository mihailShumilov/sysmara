import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { specErrorMap, formatIssuePath } from '../../src/spec/zod-messages.js';
import { parseSpecFile } from '../../src/spec/parser.js';
import { entitiesFileSchema, handlerContextSchema, sysmaraConfigSchema } from '../../src/spec/schemas.js';
import { changePlanSummarySchema } from '../../src/plan/schema.js';

/** Messages produced by `schema` for `value` under the SysMARA error map. */
function messages(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value, { error: specErrorMap });
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe('specErrorMap — invalid_type', () => {
  it('reports a missing value as "Required"', () => {
    expect(messages(z.object({ a: z.string() }), {})).toEqual(['Required']);
  });

  it('reports expected and received types', () => {
    expect(messages(z.string(), 42)).toEqual(['Expected string, received number']);
    expect(messages(z.object({}), [])).toEqual(['Expected object, received array']);
    expect(messages(z.array(z.string()), null)).toEqual(['Expected array, received null']);
    expect(messages(z.boolean(), 'yes')).toEqual(['Expected boolean, received string']);
  });

  it('names records "object"', () => {
    expect(messages(z.record(z.string(), z.string()), 'x')).toEqual(['Expected object, received string']);
  });

  it('reports NaN and non-finite numbers', () => {
    expect(messages(z.number(), Number.NaN)).toEqual(['Expected number, received nan']);
    expect(messages(z.number(), Infinity)).toEqual(['Number must be finite']);
  });

  it('reports non-integers', () => {
    expect(messages(z.number().int(), 1.5)).toEqual(['Expected integer, received float']);
  });

  it('classifies dates, maps, sets, promises and functions', () => {
    const s = z.string();
    expect(messages(s, new Date(0))).toEqual(['Expected string, received date']);
    expect(messages(s, new Map())).toEqual(['Expected string, received map']);
    expect(messages(s, new Set())).toEqual(['Expected string, received set']);
    expect(messages(s, Promise.resolve())).toEqual(['Expected string, received promise']);
    expect(messages(s, () => 1)).toEqual(['Expected string, received function']);
  });
});

describe('specErrorMap — enums', () => {
  const level = z.enum(['low', 'high']);

  it('lists the allowed values and the received string', () => {
    expect(messages(level, 'mid')).toEqual(["Invalid enum value. Expected 'low' | 'high', received 'mid'"]);
  });

  it('reports a non-string value by type', () => {
    expect(messages(level, 3)).toEqual(["Expected 'low' | 'high', received number"]);
  });

  it('reports a missing enum value as "Required"', () => {
    expect(messages(z.object({ level }), {})).toEqual(['Required']);
  });

  it('quotes only string literals', () => {
    expect(messages(z.literal(1), 2)).toEqual(["Invalid enum value. Expected 1, received '2'"]);
  });
});

describe('specErrorMap — sizes', () => {
  it.each<[string, z.ZodType, unknown, string]>([
    ['string min', z.string().min(1), '', 'String must contain at least 1 character(s)'],
    ['string exact', z.string().length(2), 'a', 'String must contain exactly 2 character(s)'],
    ['string max', z.string().max(1), 'ab', 'String must contain at most 1 character(s)'],
    ['number min', z.number().min(0), -1, 'Number must be greater than or equal to 0'],
    ['number gt', z.number().gt(0), 0, 'Number must be greater than 0'],
    ['number max', z.number().max(1), 2, 'Number must be less than or equal to 1'],
    ['number lt', z.number().lt(1), 1, 'Number must be less than 1'],
    ['array min', z.array(z.string()).min(1), [], 'Array must contain at least 1 element(s)'],
    ['array exact', z.array(z.string()).length(1), [], 'Array must contain exactly 1 element(s)'],
    ['array max', z.array(z.string()).max(1), ['a', 'b'], 'Array must contain at most 1 element(s)'],
    ['set max', z.set(z.string()).max(0), new Set(['a']), 'Array must contain at most 0 element(s)'],
    ['bigint min', z.bigint().min(2n), 1n, 'Number must be greater than or equal to 2'],
    ['bigint max', z.bigint().max(1n), 2n, 'BigInt must be less than or equal to 1'],
  ])('%s', (_label, schema, value, expected) => {
    expect(messages(schema, value)).toEqual([expected]);
  });

  it('falls back to "Invalid input" for other origins', () => {
    expect(messages(z.date().min(new Date(1)), new Date(0))).toEqual(['Invalid input']);
    expect(messages(z.date().max(new Date(0)), new Date(1))).toEqual(['Invalid input']);
  });
});

describe('specErrorMap — formats, unions and others', () => {
  it('uses "Invalid" for a regex without a custom message', () => {
    expect(messages(z.string().regex(/^a/), 'b')).toEqual(['Invalid']);
  });

  it('keeps a message set on the schema', () => {
    expect(messages(z.string().regex(/^\//, 'Route path must start with "/"'), 'x')).toEqual([
      'Route path must start with "/"',
    ]);
  });

  it('describes string prefix, suffix, substring and named formats', () => {
    expect(messages(z.string().startsWith('a'), 'b')).toEqual(['Invalid input: must start with "a"']);
    expect(messages(z.string().endsWith('a'), 'b')).toEqual(['Invalid input: must end with "a"']);
    expect(messages(z.string().includes('a'), 'b')).toEqual(['Invalid input: must include "a"']);
    expect(messages(z.email(), 'nope')).toEqual(['Invalid email']);
  });

  it('reports union, custom, unknown-key and multiple-of failures', () => {
    expect(messages(z.union([z.string(), z.number()]), {})).toEqual(['Invalid input']);
    expect(messages(z.string().refine(() => false), 'x')).toEqual(['Invalid input']);
    expect(messages(z.strictObject({}), { a: 1, b: 2 })).toEqual(["Unrecognized key(s) in object: 'a', 'b'"]);
    expect(messages(z.number().multipleOf(3), 4)).toEqual(['Number must be a multiple of 3']);
  });

  it("defers to zod's own message for issue kinds it does not map", () => {
    const result = z.record(z.string().min(2), z.string()).safeParse({ a: 'x' }, { error: specErrorMap });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('invalid_key');
    expect(result.error?.issues[0]?.message).toBe('Invalid key in record');
  });
});

describe('formatIssuePath', () => {
  it('joins string, number and symbol segments with dots', () => {
    expect(formatIssuePath(['fields', 0, 'name'])).toBe('fields.0.name');
    expect(formatIssuePath([])).toBe('');
    expect(formatIssuePath([Symbol('s')])).toBe('Symbol(s)');
  });
});

describe('stable messages through SysMARA entry points', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('parseSpecFile reports zod-3-compatible messages and paths', async () => {
    const file = join(dir, 'entities.yaml');
    await writeFile(file, '- name: User\n  fields:\n    - name: 1\n      type: string\n  module: auth\n');
    const result = await parseSpecFile(file, entitiesFileSchema);
    expect(result.data).toBeNull();
    expect(result.diagnostics.map((d) => [d.path, d.message])).toEqual([
      ['0.description', 'Required'],
      ['0.fields.0.name', 'Expected string, received number'],
      ['0.fields.0.required', 'Required'],
    ]);
  });

  it('config, plan and runtime schemas keep their messages under the map', () => {
    expect(messages(sysmaraConfigSchema.shape.logLevel, 'loud')).toEqual([
      "Invalid enum value. Expected 'debug' | 'info' | 'warn' | 'error', received 'loud'",
    ]);
    expect(messages(changePlanSummarySchema.shape.estimatedImpactRadius, 1.5)).toEqual([
      'Expected integer, received float',
    ]);
    expect(messages(handlerContextSchema.shape.params, { a: 1 })).toEqual(['Expected string, received number']);
  });
});
