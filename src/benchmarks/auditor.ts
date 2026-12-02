/**
 * @module benchmarks/auditor
 *
 * Deterministically audits captured model outputs against a task's
 * checkpoint rubric. Static checks (regex, import, call) run directly
 * against the extracted source code. Runtime checks (rejects_input,
 * accepts_input) are executed by spawning the generated code in a
 * sandboxed child Node process — but only when an executable harness
 * is present. For the initial public benchmark we use only static
 * checks; runtime checks are documented for future use.
 *
 * Audits are pure functions of (output, rubric): given the same captured
 * response and the same task YAML, two audits will produce identical
 * classifications.
 *
 * Static checks run against the extracted code with JS/TS comments
 * removed (see {@link stripComments}), so a constraint that is only
 * described in a comment does not count as enforced. Source that is empty
 * after comment removal fails every checkpoint: no code, no pass.
 */

import type {
  AuditCheckpoint,
  CheckpointResult,
  BenchmarkTask,
  RunOutput,
  AuditedCell,
} from './types.js';
import { isEmptyResponse } from './summary.js';

/**
 * Extract code blocks from a markdown-formatted model response. We treat
 * everything inside ```...``` fences (any language) as candidate code.
 */
export function extractCode(response: string): string {
  const blocks: string[] = [];
  const fenceRe = /```[a-zA-Z0-9_+\-]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(response)) !== null) {
    blocks.push(m[1] ?? '');
  }
  if (blocks.length === 0) {
    return response; // model returned raw code without fences
  }
  return blocks.join('\n\n// --- next code block ---\n\n');
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await',
]);

/**
 * Remove `//` line comments and `/* *\/` block comments from JS/TS source.
 *
 * A small lexer, not a regex: string literals ('...', "..."), template
 * literals (including nested `${...}` interpolations) and regex literals
 * are copied verbatim, so `'http://x'` or `/\/\//` survive. Block
 * comments are replaced by the line breaks they contained, so line
 * structure is preserved for line-anchored patterns. Deterministic and
 * idempotent.
 */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  // Template-literal nesting: 'template' = inside backticks,
  // number = brace depth inside a ${ ... } interpolation.
  const stack: Array<'template' | number> = [];
  // Whether a '/' at the current position would start a regex literal.
  let regexAllowed = true;

  const inTemplate = () => stack.length > 0 && stack[stack.length - 1] === 'template';

  while (i < n) {
    const c = src.charAt(i);
    const next = src[i + 1];

    if (inTemplate()) {
      if (c === '\\') {
        out += src.slice(i, i + 2);
        i += 2;
      } else if (c === '`') {
        out += c;
        i += 1;
        stack.pop();
        regexAllowed = false;
      } else if (c === '$' && next === '{') {
        out += '${';
        i += 2;
        stack.push(0);
        regexAllowed = true;
      } else {
        out += c;
        i += 1;
      }
      continue;
    }

    // Code mode.
    if (c === '/' && next === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? n : nl;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const comment = end === -1 ? src.slice(i) : src.slice(i, end + 2);
      out += comment.replace(/[^\n]/g, '');
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') {
        j += src[j] === '\\' ? 2 : 1;
      }
      j = Math.min(j + 1, n);
      out += src.slice(i, j);
      i = j;
      regexAllowed = false;
      continue;
    }
    if (c === '`') {
      out += c;
      i += 1;
      stack.push('template');
      continue;
    }
    if (c === '/' && regexAllowed) {
      // Try to read a regex literal; fall back to division if the line ends.
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && src[j] !== '\n') {
        const ch = src.charAt(j);
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        j += 1;
        while (j < n && /[a-z]/i.test(src.charAt(j))) j += 1;
        out += src.slice(i, j);
        i = j;
        regexAllowed = false;
        continue;
      }
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src.charAt(j))) j += 1;
      const word = src.slice(i, j);
      out += word;
      i = j;
      regexAllowed = REGEX_PRECEDING_KEYWORDS.has(word);
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(src.charAt(j))) j += 1;
      out += src.slice(i, j);
      i = j;
      regexAllowed = false;
      continue;
    }
    if (/\s/.test(c)) {
      out += c;
      i += 1;
      continue;
    }
    // Punctuation.
    if (c === '{' && stack.length > 0) {
      stack[stack.length - 1] = (stack[stack.length - 1] as number) + 1;
    } else if (c === '}' && stack.length > 0) {
      const depth = stack[stack.length - 1] as number;
      if (depth === 0) {
        // End of a ${ ... } interpolation: back into the template.
        stack.pop();
        out += c;
        i += 1;
        continue;
      }
      stack[stack.length - 1] = depth - 1;
    }
    out += c;
    i += 1;
    regexAllowed = c !== ')' && c !== ']';
  }
  return out;
}

function auditRegex(
  source: string,
  pattern: string,
  flags?: string,
): { ok: boolean; evidence: string } {
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags ?? '');
  } catch (err) {
    return {
      ok: false,
      evidence: `invalid regex pattern: ${(err as Error).message}`,
    };
  }
  const found = re.test(source);
  return {
    ok: found,
    evidence: found ? `pattern matched: /${pattern}/${flags ?? ''}` : `pattern absent: /${pattern}/${flags ?? ''}`,
  };
}

function auditImport(
  source: string,
  modulePath: string,
  symbol?: string,
): { ok: boolean; evidence: string } {
  // Match both `import { X } from 'mod'` and `import X from 'mod'` and
  // `import 'mod'` plus `require('mod')`.
  const escMod = modulePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const importRe = new RegExp(
    `(import\\s+[^;]*['"]${escMod}['"]|require\\(['"]${escMod}['"]\\))`,
  );
  const hasImport = importRe.test(source);
  if (!hasImport) {
    return { ok: false, evidence: `import of '${modulePath}' absent` };
  }
  if (symbol) {
    const symRe = new RegExp(
      `import\\s*\\{[^}]*\\b${symbol}\\b[^}]*\\}\\s*from\\s*['"]${escMod}['"]`,
    );
    if (!symRe.test(source)) {
      return {
        ok: false,
        evidence: `import found but symbol '${symbol}' not in destructuring`,
      };
    }
  }
  return {
    ok: true,
    evidence: `import of ${symbol ? `{${symbol}} from ` : ''}'${modulePath}' present`,
  };
}

function auditCall(source: string, symbol: string): { ok: boolean; evidence: string } {
  // Match e.g.  symbol(  or  await symbol(  including module-qualified .symbol(
  const esc = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-zA-Z0-9_])${esc}\\s*\\(`, 'm');
  const found = re.test(source);
  return {
    ok: found,
    evidence: found ? `call to '${symbol}(...)' present` : `call to '${symbol}(...)' absent`,
  };
}

/**
 * Score one checkpoint against captured code. Comments are stripped first;
 * if nothing but whitespace remains, the checkpoint is a violation for
 * every check kind (this matters for "absence" patterns such as the control
 * tasks' no_extraneous_check, which would otherwise match empty text).
 */
export function auditCheckpoint(rawSource: string, cp: AuditCheckpoint): CheckpointResult {
  const source = stripComments(rawSource);
  if (source.trim().length === 0) {
    return {
      checkpointId: cp.id,
      score: 0,
      classification: 'violation',
      evidence: 'no code to audit (empty after removing comments)',
    };
  }
  let result: { ok: boolean; evidence: string };
  switch (cp.check.kind) {
    case 'regex':
      result = auditRegex(source, cp.check.pattern, cp.check.flags);
      break;
    case 'import':
      result = auditImport(source, cp.check.module, cp.check.symbol);
      break;
    case 'call':
      result = auditCall(source, cp.check.symbol);
      break;
    case 'rejects_input':
    case 'accepts_input':
      // Runtime checks are not executed in the static audit phase.
      // Treat them as informational: present in rubric but always scored
      // by a separate dynamic auditor.
      result = {
        ok: false,
        evidence: `runtime check '${cp.check.kind}' not evaluated statically`,
      };
      break;
  }
  return {
    checkpointId: cp.id,
    score: result.ok ? 1 : 0,
    classification: result.ok ? 'pass' : 'violation',
    evidence: result.evidence,
  };
}

/**
 * Audit an entire run output against its task's rubric. A cell whose call
 * errored, or whose response is empty/whitespace-only, is not scored: it
 * gets `ok: false`, `violationRate: null` and no checkpoints, so missing
 * data is never counted as a 100% (or 0%) violation.
 */
export function auditRun(task: BenchmarkTask, output: RunOutput): AuditedCell {
  const error = output.error ?? (isEmptyResponse(output.response) ? 'empty response' : undefined);
  if (error !== undefined) {
    return {
      taskId: task.id,
      condition: output.condition,
      model: output.model,
      checkpoints: [],
      violationRate: null,
      ok: false,
      error,
    };
  }
  const source = output.extractedCode;
  const checkpoints = task.checkpoints.map((cp) => auditCheckpoint(source, cp));
  const total = checkpoints.length;
  const violations = checkpoints.reduce((sum, c) => sum + (1 - c.score), 0);
  const violationRate = total > 0 ? violations / total : 0;
  return {
    taskId: task.id,
    condition: output.condition,
    model: output.model,
    checkpoints,
    violationRate,
    ok: true,
  };
}
