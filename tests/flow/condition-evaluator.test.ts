import { describe, it, expect } from 'vitest';
import { evaluateCondition } from '../../src/flow/condition-evaluator.js';
import { FlowExecutor } from '../../src/flow/executor.js';
import type { CapabilityHandler } from '../../src/flow/executor.js';
import type { FlowContext } from '../../src/flow/types.js';
import type { SystemSpecs } from '../../src/types/index.js';

function makeContext(overrides: Partial<FlowContext> = {}): FlowContext {
  return {
    flowId: 'flow-1',
    flowName: 'test_flow',
    triggeredBy: 'test',
    input: {
      role: 'admin',
      amount: 1500,
      active: true,
      disabled: false,
      nickname: null,
      tags: { primary: 'red' },
      label: 'say "hi"',
      negative: -5,
      ratio: 0.5,
    },
    output: {},
    stepOutputs: { create_user: { id: 'u1' } },
    startedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const ctx = makeContext();
const evaluate = (expr: string): boolean => evaluateCondition(expr, ctx);

describe('evaluateCondition operators', () => {
  it.each<[string, boolean]>([
    ['context.input.role === "admin"', true],
    ['context.input.role === "member"', false],
    ['context.input.role == "admin"', true],
    ["context.input.role == 'admin'", true],
    ['context.input.role !== "member"', true],
    ['context.input.role !== "admin"', false],
    ['context.input.role != "member"', true],
    ['context.input.amount > 1000', true],
    ['context.input.amount > 1500', false],
    ['context.input.amount < 2000', true],
    ['context.input.amount < 1500', false],
    ['context.input.amount >= 1500', true],
    ['context.input.amount >= 1501', false],
    ['context.input.amount <= 1500', true],
    ['context.input.amount <= 1499', false],
    ['context.input.negative < -4', true],
    ['context.input.ratio === 0.5', true],
  ])('%s → %s', (expr, expected) => {
    expect(evaluate(expr)).toBe(expected);
  });

  it('uses strict equality for == (no type coercion)', () => {
    expect(evaluate('context.input.amount == "1500"')).toBe(false);
  });

  it('compares against literal true/false/null/undefined', () => {
    expect(evaluate('context.input.active === true')).toBe(true);
    expect(evaluate('context.input.disabled === false')).toBe(true);
    expect(evaluate('context.input.nickname === null')).toBe(true);
    expect(evaluate('context.input.missing === undefined')).toBe(true);
  });

  it('decodes backslash escapes inside string literals', () => {
    expect(evaluate('context.input.label === "say \\"hi\\""')).toBe(true);
  });
});

describe('evaluateCondition logical operators and precedence', () => {
  it.each<[string, boolean]>([
    ['context.input.active && context.input.amount > 1000', true],
    ['context.input.active and context.input.disabled', false],
    ['context.input.active AND context.input.active', true],
    ['context.input.disabled || context.input.active', true],
    ['context.input.disabled or context.input.disabled', false],
    ['context.input.disabled OR context.input.active', true],
    ['not context.input.disabled', true],
    ['NOT context.input.active', false],
    ['not context.input.role === "member"', true],
    ['not not context.input.active', true],
  ])('%s → %s', (expr, expected) => {
    expect(evaluate(expr)).toBe(expected);
  });

  it('binds && tighter than ||', () => {
    // true || (false && false) → true; (true || false) && false would be false
    expect(evaluate('true || false && false')).toBe(true);
  });

  it('parentheses override precedence', () => {
    expect(evaluate('(true || false) && false')).toBe(false);
  });

  it('supports nested parentheses', () => {
    expect(evaluate('((context.input.amount > 1000) && (context.input.role === "admin"))')).toBe(true);
  });

  it('coerces a bare value to boolean', () => {
    expect(evaluate('context.input.role')).toBe(true);
    expect(evaluate('context.input.nickname')).toBe(false);
    expect(evaluate('0')).toBe(false);
    expect(evaluate('""')).toBe(false);
  });
});

describe('evaluateCondition property resolution', () => {
  it('resolves nested step outputs', () => {
    expect(evaluate('context.stepOutputs.create_user.id === "u1"')).toBe(true);
  });

  it('returns undefined for a missing leaf', () => {
    expect(evaluate('context.input.nope === undefined')).toBe(true);
  });

  it('returns undefined when traversing through a missing object', () => {
    expect(evaluate('context.stepOutputs.missing_step.id === undefined')).toBe(true);
  });

  it('returns undefined when traversing through a primitive', () => {
    expect(evaluate('context.input.role.length === undefined')).toBe(true);
  });

  it('returns undefined for paths not rooted at context', () => {
    expect(evaluate('input.role === undefined')).toBe(true);
    expect(evaluate('process.env === undefined')).toBe(true);
  });

  it('treats an empty or whitespace-only condition as true', () => {
    expect(evaluate('')).toBe(true);
    expect(evaluate('   ')).toBe(true);
  });
});

describe('evaluateCondition errors', () => {
  it('throws on an unexpected character', () => {
    expect(() => evaluate('context.input.amount + 1')).toThrow("Unexpected character '+' at position 21");
  });

  it('throws on a single & or |', () => {
    expect(() => evaluate('true & false')).toThrow("Unexpected character '&'");
    expect(() => evaluate('true | false')).toThrow("Unexpected character '|'");
  });

  it('throws on an unexpected end of expression', () => {
    expect(() => evaluate('context.input.amount >')).toThrow('Unexpected end of expression');
    expect(() => evaluate('true &&')).toThrow('Unexpected end of expression');
  });

  it('throws on an unexpected token in primary position', () => {
    expect(() => evaluate(')')).toThrow('Unexpected token: rparen ")"');
    expect(() => evaluate('=== 1')).toThrow('Unexpected token: operator "==="');
  });

  it('throws on an unsupported operator', () => {
    expect(() => evaluate('context.input.role = "admin"')).toThrow('Unsupported operator: =');
  });

  it('supports ! as a prefix negation', () => {
    expect(evaluate('!context.input.disabled')).toBe(true);
    expect(evaluate('!context.input.active')).toBe(false);
    expect(evaluate('!!context.input.role')).toBe(true);
    expect(evaluate('!context.input.disabled && context.input.active')).toBe(true);
    expect(evaluate('!(context.input.amount > 1000)')).toBe(false);
  });

  it('binds ! tighter than comparisons, unlike the not keyword', () => {
    // (!false) === true
    expect(evaluate('!context.input.disabled === true')).toBe(true);
    // !(false === true)
    expect(evaluate('not context.input.disabled === true')).toBe(true);
    // (!"admin") === "admin" vs !("admin" === "admin")
    expect(evaluate('!context.input.role === "admin"')).toBe(false);
    expect(evaluate('not context.input.role === "admin"')).toBe(false);
  });

  it('still lexes != and !== as comparison operators', () => {
    expect(evaluate('context.input.role != "member"')).toBe(true);
    expect(evaluate('context.input.role !== "admin"')).toBe(false);
  });

  it('rejects trailing tokens after a complete expression', () => {
    expect(() => evaluate('context.input.disabled context.input.active')).toThrow(
      'Unexpected trailing token: identifier "context" at token 5',
    );
    expect(() => evaluate('true)')).toThrow('Unexpected trailing token: rparen ")"');
  });

  it('rejects an unbalanced opening parenthesis', () => {
    expect(() => evaluate('(context.input.active')).toThrow('Missing closing parenthesis');
    expect(() => evaluate('((true)')).toThrow('Missing closing parenthesis');
  });

  it('rejects an unterminated string literal', () => {
    expect(() => evaluate('context.input.role === "admin')).toThrow('Unterminated string literal');
  });

  it('throws when ! has no operand', () => {
    expect(() => evaluate('!')).toThrow('Unexpected end of expression');
  });
});

describe('FlowExecutor condition handling', () => {
  function makeSpecs(condition: string): SystemSpecs {
    return {
      entities: [],
      capabilities: [
        { name: 'noop', description: 'x', module: 'm', entities: [], input: [], output: [], policies: [], invariants: [] },
      ],
      policies: [],
      invariants: [],
      modules: [],
      flows: [
        {
          name: 'conditional',
          description: 'x',
          trigger: 'noop',
          module: 'm',
          steps: [{ name: 'guarded', action: 'noop', onFailure: 'abort', condition }],
        },
      ],
      safeEditZones: [],
      glossary: [],
    };
  }

  const handler: CapabilityHandler = async () => ({ ran: true });

  it('skips a step with CONDITION_EVAL_ERROR when the condition is malformed', async () => {
    const executor = new FlowExecutor(makeSpecs('context.input.x +'), { capabilityHandler: handler });
    const record = await executor.execute('conditional', {});
    const step = record.steps[0];
    expect(record.status).toBe('completed');
    expect(step?.status).toBe('skipped');
    expect(step?.error?.code).toBe('CONDITION_EVAL_ERROR');
    expect(step?.error?.message).toContain("Unexpected character '+'");
    expect(step?.error?.capability).toBe('noop');
  });

  it('skips a step without an error when the condition is false', async () => {
    const executor = new FlowExecutor(makeSpecs('context.input.go === true'), { capabilityHandler: handler });
    const record = await executor.execute('conditional', { go: false });
    expect(record.steps[0]?.status).toBe('skipped');
    expect(record.steps[0]?.error).toBeUndefined();
  });

  it('runs a step when the condition is true', async () => {
    const executor = new FlowExecutor(makeSpecs('context.input.go === true'), { capabilityHandler: handler });
    const record = await executor.execute('conditional', { go: true });
    expect(record.steps[0]?.status).toBe('completed');
    expect(record.steps[0]?.output).toEqual({ ran: true });
  });
});
