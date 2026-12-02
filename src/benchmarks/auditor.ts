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

/** Score one checkpoint against captured code. */
export function auditCheckpoint(source: string, cp: AuditCheckpoint): CheckpointResult {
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
