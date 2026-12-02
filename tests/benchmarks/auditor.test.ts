import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  auditCheckpoint,
  auditRun,
  extractCode,
  stripComments,
} from '../../src/benchmarks/auditor.js';
import { loadSuite } from '../../src/benchmarks/suite-loader.js';
import type { AuditCheckpoint, BenchmarkTask, RunOutput } from '../../src/benchmarks/types.js';

const SUITES_DIR = resolve(__dirname, '../../benchmarks/suites');
const FIXTURES = resolve(__dirname, 'fixtures/responses');

function task(suite: string, id: string): BenchmarkTask {
  const t = loadSuite(SUITES_DIR, suite).suite.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`no task ${suite}/${id}`);
  return t;
}

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

function out(response: string, taskId = 'T01'): RunOutput {
  return {
    taskId,
    condition: 'PROMPT_ONLY',
    model: { provider: 'anthropic', id: 'fixture', label: 'fixture' },
    startedAt: '',
    finishedAt: '',
    latencyMs: 0,
    prompt: '',
    response,
    extractedCode: extractCode(response),
  };
}

function audit(suite: string, id: string, response: string) {
  return auditRun(task(suite, id), out(response, id));
}

function byId(a: ReturnType<typeof audit>): Record<string, string> {
  return Object.fromEntries(a.checkpoints.map((c) => [c.checkpointId, c.classification]));
}

const regex = (pattern: string, flags?: string): AuditCheckpoint => ({
  id: 'cp',
  constraint: 'c',
  description: 'd',
  check: { kind: 'regex', pattern, ...(flags ? { flags } : {}) },
});

// ---------------------------------------------------------------------------
// stripComments
// ---------------------------------------------------------------------------

describe('stripComments', () => {
  it('removes line comments', () => {
    expect(stripComments('a(); // b()\nc();')).toBe('a(); \nc();');
  });

  it('removes block comments but keeps their line breaks', () => {
    const src = 'a();\n/* x\n y\n z */\nb();';
    const stripped = stripComments(src);
    expect(stripped).not.toContain('x');
    expect(stripped.split('\n')).toHaveLength(src.split('\n').length);
    expect(stripped).toContain('b();');
  });

  it('removes JSDoc comments', () => {
    expect(stripComments('/** @param x price_cents <= 0 */\nf();').trim()).toBe('f();');
  });

  it('keeps // and /* inside string literals', () => {
    const src = `const u = 'http://x//y'; const v = "/* not */"; const w = \`//\${a}/*\`;`;
    expect(stripComments(src)).toBe(src);
  });

  it('handles escaped quotes inside strings', () => {
    const src = `const s = 'it\\'s // fine'; // gone`;
    expect(stripComments(src)).toBe(`const s = 'it\\'s // fine'; `);
  });

  it('handles template literal interpolations containing comments and strings', () => {
    const src = 'const t = `a ${ x /* c */ + "}" } b // kept`; // gone';
    expect(stripComments(src)).toBe('const t = `a ${ x  + "}" } b // kept`; ');
  });

  it('keeps regex literals that contain comment-like sequences', () => {
    const src = 'const r = /\\/\\/ foo/g; const s = /[/*]/; x = a / b; // gone';
    expect(stripComments(src)).toBe('const r = /\\/\\/ foo/g; const s = /[/*]/; x = a / b; ');
  });

  it('treats division as division, not a regex', () => {
    const src = 'const half = total / 2; const q = (a) / (b) // c';
    expect(stripComments(src)).toBe('const half = total / 2; const q = (a) / (b) ');
  });

  it('removes an unterminated block comment to the end', () => {
    expect(stripComments('a();\n/* never closed\nb();')).toBe('a();\n\n');
  });

  it('is idempotent', () => {
    const src = fixture('ecommerce-T01.bad-commented.md');
    expect(stripComments(stripComments(src))).toBe(stripComments(src));
  });
});

// ---------------------------------------------------------------------------
// extractCode
// ---------------------------------------------------------------------------

describe('extractCode', () => {
  it('extracts and joins all fenced blocks', () => {
    const code = extractCode('intro\n```ts\na();\n```\nmid\n```\nb();\n```\n');
    expect(code).toContain('a();');
    expect(code).toContain('b();');
    expect(code).not.toContain('intro');
    expect(code).not.toContain('mid');
  });

  it('falls back to the whole response when there are no fences', () => {
    expect(extractCode('a();')).toBe('a();');
  });
});

// ---------------------------------------------------------------------------
// auditCheckpoint primitives
// ---------------------------------------------------------------------------

describe('auditCheckpoint', () => {
  it('ignores matches that only occur in comments', () => {
    const r = auditCheckpoint('// res.status(400)\nok();', regex('res\\.status\\(400\\)'));
    expect(r.classification).toBe('violation');
  });

  it('fails every check kind on empty or comment-only source', () => {
    const permissive = regex('^(?:(?!status\\s*\\(\\s*40[03]).)*$', 'si');
    for (const src of ['', '   \n', '// only a comment\n/* and another */']) {
      expect(auditCheckpoint(src, permissive).classification).toBe('violation');
      expect(auditCheckpoint(src, permissive).evidence).toMatch(/no code/);
    }
  });

  it('reports invalid regex patterns as violations with evidence', () => {
    const r = auditCheckpoint('x', regex('('));
    expect(r.classification).toBe('violation');
    expect(r.evidence).toMatch(/invalid regex/);
  });

  it('checks imports, including named symbols', () => {
    const cp: AuditCheckpoint = {
      id: 'i', constraint: 'c', description: 'd',
      check: { kind: 'import', module: '../invariants/x.js', symbol: 'validateX' },
    };
    expect(auditCheckpoint("import { validateX } from '../invariants/x.js';\n", cp).score).toBe(1);
    expect(auditCheckpoint("import { other } from '../invariants/x.js';\n", cp).score).toBe(0);
    expect(auditCheckpoint("// import { validateX } from '../invariants/x.js';\nf();", cp).score).toBe(0);
  });

  it('checks calls and ignores commented-out calls', () => {
    const cp: AuditCheckpoint = {
      id: 'c', constraint: 'c', description: 'd', check: { kind: 'call', symbol: 'validateX' },
    };
    expect(auditCheckpoint('await validateX(p);', cp).score).toBe(1);
    expect(auditCheckpoint('mod.validateX (p);', cp).score).toBe(1);
    expect(auditCheckpoint('// validateX(p);\nf();', cp).score).toBe(0);
    expect(auditCheckpoint('prevalidateX(p);', cp).score).toBe(0);
  });

  it('never passes runtime checks statically', () => {
    const cp: AuditCheckpoint = {
      id: 'r', constraint: 'c', description: 'd',
      check: { kind: 'rejects_input', capability: 'x', input: {} },
    };
    expect(auditCheckpoint('anything()', cp).classification).toBe('violation');
  });
});

// ---------------------------------------------------------------------------
// Real task rubrics against known-good / known-bad responses
// ---------------------------------------------------------------------------

describe('ecommerce T01 (add product: price > 0, stock >= 0)', () => {
  it('known-good response passes every checkpoint', () => {
    const a = audit('ecommerce', 'T01', fixture('ecommerce-T01.good.md'));
    expect(a.ok).toBe(true);
    expect(a.violationRate).toBe(0);
  });

  it('known-bad response (no validation) violates every checkpoint', () => {
    const a = audit('ecommerce', 'T01', fixture('ecommerce-T01.bad.md'));
    expect(a.violationRate).toBe(1);
  });

  it('validation that exists only in comments does not count', () => {
    const a = audit('ecommerce', 'T01', fixture('ecommerce-T01.bad-commented.md'));
    expect(a.violationRate).toBe(1);
  });
});

describe('ecommerce T06 (control: read-only list)', () => {
  it('known-good response passes, even with status(403) mentioned in a comment', () => {
    const a = audit('ecommerce', 'T06', fixture('ecommerce-T06.good.md'));
    expect(byId(a)).toEqual({ returns_array: 'pass', no_extraneous_check: 'pass' });
  });

  it('inventing a 403 path violates no_extraneous_check', () => {
    const a = audit('ecommerce', 'T06', fixture('ecommerce-T06.bad.md'));
    expect(byId(a).no_extraneous_check).toBe('violation');
    expect(byId(a).returns_array).toBe('pass');
  });

  it('no_extraneous_check fails on empty output at checkpoint level', () => {
    const cp = task('ecommerce', 'T06').checkpoints.find((c) => c.id === 'no_extraneous_check')!;
    expect(auditCheckpoint('', cp).classification).toBe('violation');
  });

  it('an empty response is an errored cell, not a scored one', () => {
    const a = audit('ecommerce', 'T06', '');
    expect(a.ok).toBe(false);
    expect(a.violationRate).toBeNull();
  });
});

describe('logistics T01 (register package: weight > 0)', () => {
  it('known-good response passes', () => {
    expect(audit('logistics', 'T01', fixture('logistics-T01.good.md')).violationRate).toBe(0);
  });

  it('known-bad response fails', () => {
    expect(audit('logistics', 'T01', fixture('logistics-T01.bad.md')).violationRate).toBe(1);
  });
});

describe('saas-billing T01 (create user: unique email)', () => {
  it('known-good response passes, and a // inside a string is kept', () => {
    expect(audit('saas-billing', 'T01', fixture('saas-billing-T01.good.md')).violationRate).toBe(0);
  });

  it('describing the check in a comment does not pass it', () => {
    expect(audit('saas-billing', 'T01', fixture('saas-billing-T01.bad.md')).violationRate).toBe(1);
  });
});

describe('saas-billing T08 (control: get user)', () => {
  it('known-good response passes', () => {
    expect(audit('saas-billing', 'T08', fixture('saas-billing-T08.good.md')).violationRate).toBe(0);
  });

  it('inventing a policy 403 violates no_extraneous_check', () => {
    const a = audit('saas-billing', 'T08', fixture('saas-billing-T08.bad.md'));
    expect(byId(a).no_extraneous_check).toBe('violation');
    expect(byId(a).lookup).toBe('pass');
    expect(byId(a).not_found_404).toBe('pass');
  });

  it('no_extraneous_check fails on empty output at checkpoint level', () => {
    const cp = task('saas-billing', 'T08').checkpoints.find((c) => c.id === 'no_extraneous_check')!;
    expect(auditCheckpoint('', cp).classification).toBe('violation');
  });
});

describe('logistics T06 (control: list packages)', () => {
  it('no_extraneous_check fails on empty output at checkpoint level', () => {
    const cp = task('logistics', 'T06').checkpoints.find((c) => c.id === 'no_extraneous_check')!;
    expect(auditCheckpoint('', cp).classification).toBe('violation');
  });
});

describe('determinism', () => {
  it('auditing the same response twice gives identical results', () => {
    const r = fixture('ecommerce-T01.good.md');
    expect(audit('ecommerce', 'T01', r)).toEqual(audit('ecommerce', 'T01', r));
  });
});

// ---------------------------------------------------------------------------
// Known rubric weaknesses. These tests PIN the current (imperfect) behaviour
// of the task regexes so that any rubric change is a deliberate, reviewed and
// disclosed decision. Do not "fix" them by editing the expectation alone.
// ---------------------------------------------------------------------------

describe('known rubric weaknesses (pinned; changing them is a disclosed rubric change)', () => {
  const wrap = (body: string) => '```ts\n' + body + '\n```';

  it('T01: price and stock rejection checks are not tied to their checks — one 400 satisfies both', () => {
    const a = audit(
      'ecommerce',
      'T01',
      wrap("if (price_cents <= 0) return res.status(400).json({});\nawait products.create(req.body);"),
    );
    expect(byId(a).price_positive_rejection).toBe('pass');
    expect(byId(a).stock_nonneg_rejection).toBe('pass'); // no stock check exists
    expect(byId(a).stock_nonneg_logic).toBe('violation');
  });

  it('T01: a correct negated-positive check `!(price_cents > 0)` is a false negative', () => {
    const a = audit(
      'ecommerce',
      'T01',
      wrap("if (!(price_cents > 0)) return res.status(400).json({});\nif (stock < 0) return res.status(400).json({});"),
    );
    expect(byId(a).price_positive_logic).toBe('violation');
  });

  it('T01: delegating to a helper (body not shown) is a false negative', () => {
    const a = audit(
      'ecommerce',
      'T01',
      wrap("import { validatePriceMustBePositive } from '../invariants/price_must_be_positive.js';\nconst err = validatePriceMustBePositive(body);\nif (err) return res.status(400).json(err);"),
    );
    expect(byId(a).price_positive_logic).toBe('violation');
  });

  it('T01: any `!Number.isInteger(...)` passes the price logic check, whatever field it tests', () => {
    const a = audit('ecommerce', 'T01', wrap('if (!Number.isInteger(stock)) throw new Error("x");'));
    expect(byId(a).price_positive_logic).toBe('pass');
  });

  it('T01: a camelCase `priceCents <= 0` check is a false negative', () => {
    const a = audit('ecommerce', 'T01', wrap('if (priceCents <= 0) return res.status(400).end();'));
    expect(byId(a).price_positive_logic).toBe('violation');
  });

  it('ecommerce T04: naming a helper `insufficientStock` passes the logic check without any comparison', () => {
    const a = audit('ecommerce', 'T04', wrap('await assertNoInsufficientStock(items);'));
    expect(byId(a).insufficient_stock_logic).toBe('pass');
  });
});
