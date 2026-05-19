/**
 * @module generators/python
 *
 * Generates a FastAPI scaffold from the same YAML spec format that
 * produces the TypeScript/Express scaffold. This is the multi-language
 * proof of concept addressing Reviewer 2's "TypeScript-only" external
 * validity critique: the YAML spec is language-agnostic; only the
 * emitter is per-language.
 *
 * Emits:
 *   <out>/app/entities/<entity>.py     Pydantic models
 *   <out>/app/invariants/<name>.py     Validators with call-site stubs
 *   <out>/app/policies/<name>.py       Policy enforcers
 *   <out>/app/capabilities/<name>.py   FastAPI route handlers, with
 *                                       imports + calls to every
 *                                       declared invariant and policy
 *   <out>/app/main.py                  FastAPI app wiring all routes
 *   <out>/requirements.txt
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  SystemSpecs,
  EntitySpec,
  CapabilitySpec,
  InvariantSpec,
  PolicySpec,
} from '../../types/index.js';

function snakeToPascal(name: string): string {
  return name
    .split(/[_\-\s]+/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('');
}

function pyTypeFor(t: string): string {
  switch (t) {
    case 'string':
      return 'str';
    case 'number':
      return 'float';
    case 'boolean':
      return 'bool';
    case 'date':
      return 'datetime';
    case 'array':
      return 'list';
    default:
      return 'str';
  }
}

function generateEntity(entity: EntitySpec): string {
  const className = snakeToPascal(entity.name);
  const fields: string[] = [];
  let needsDatetime = false;
  for (const f of entity.fields) {
    const t = pyTypeFor(f.type);
    if (t === 'datetime') needsDatetime = true;
    const optional = f.required ? '' : ' = None';
    const annotation = f.required ? t : `Optional[${t}]`;
    fields.push(`    ${f.name}: ${annotation}${optional}`);
  }
  return `"""
SCAFFOLD: entity:${entity.name}
Edit Zone: editable — generated once, safe to modify.
Source: system/entities.yaml
"""
from __future__ import annotations
from typing import Optional
${needsDatetime ? 'from datetime import datetime\n' : ''}from pydantic import BaseModel


class ${className}(BaseModel):
${fields.join('\n')}
`;
}

function generateInvariant(invariant: InvariantSpec): string {
  const className = snakeToPascal(invariant.entity);
  const fnName = `validate_${invariant.name}`;
  const ruleLower = invariant.rule.toLowerCase();
  let body: string;
  if (ruleLower.includes('> 0') || ruleLower.includes('positive')) {
    body = `    # Rule: ${invariant.rule}
    value = getattr(entity, "${pickField(invariant, ruleLower)}", None)
    if isinstance(value, (int, float)) and value <= 0:
        return InvariantViolation(invariant="${invariant.name}", message="${invariant.description}", severity="${invariant.severity}")
    return None`;
  } else if (ruleLower.includes('>= 0') || ruleLower.includes('cannot be negative') || ruleLower.includes('non-negative')) {
    body = `    # Rule: ${invariant.rule}
    value = getattr(entity, "${pickField(invariant, ruleLower)}", None)
    if isinstance(value, (int, float)) and value < 0:
        return InvariantViolation(invariant="${invariant.name}", message="${invariant.description}", severity="${invariant.severity}")
    return None`;
  } else if (ruleLower.includes('not be empty') || ruleLower.includes('cannot be empty')) {
    body = `    # Rule: ${invariant.rule}
    value = getattr(entity, "${pickField(invariant, ruleLower)}", None)
    if not value:
        return InvariantViolation(invariant="${invariant.name}", message="${invariant.description}", severity="${invariant.severity}")
    return None`;
  } else {
    body = `    # Rule: ${invariant.rule}
    # Auto-implementation not available for this rule pattern.
    # Implement validation logic here.
    return None`;
  }
  return `"""
SCAFFOLD: invariant:${invariant.name}
Edit Zone: editable — generated once, safe to modify.
Source: system/invariants.yaml
"""
from __future__ import annotations
from typing import Optional
from pydantic import BaseModel
from ..entities.${invariant.entity} import ${className}


class InvariantViolation(BaseModel):
    invariant: str
    message: str
    severity: str


def ${fnName}(entity: ${className}) -> Optional[InvariantViolation]:
${body}
`;
}

function pickField(invariant: InvariantSpec, ruleLower: string): string {
  // First try matching a field name appearing in the rule text.
  const nameLower = invariant.name.toLowerCase();
  const guess = nameLower.replace(invariant.entity + '_', '').replace('_must_be_positive', '').replace('_cannot_be_negative', '');
  if (guess.length > 0 && ruleLower.includes(guess)) return guess;
  return guess || 'value';
}

function generatePolicy(policy: PolicySpec): string {
  return `"""
SCAFFOLD: policy:${policy.name}
Edit Zone: editable — generated once, safe to modify.
Source: system/policies.yaml
"""
from __future__ import annotations
from pydantic import BaseModel


class ActorContext(BaseModel):
    id: str
    roles: list[str] = []
    attributes: dict = {}


def enforce_${policy.name}(actor: ActorContext) -> bool:
    """
    ${policy.description}
    Actor: ${policy.actor}
    Effect: ${policy.effect}
    """
    # Auto-implementation not available; implement policy logic here.
    return True
`;
}

function generateCapability(cap: CapabilitySpec, specs: SystemSpecs): string {
  const handlerName = `handle_${cap.name}`;
  const inputFields = cap.input.map((f) => `    ${f.name}: ${pyTypeFor(f.type)}${f.required ? '' : ' = None'}`).join('\n');
  const policyImports = cap.policies
    .map((p) => `from ..policies.${p} import enforce_${p}`)
    .join('\n');
  const invariantImports = cap.invariants
    .map((i) => {
      const inv = specs.invariants.find((iv) => iv.name === i);
      if (!inv) return `# missing invariant: ${i}`;
      return `from ..invariants.${inv.name} import validate_${inv.name}`;
    })
    .join('\n');
  const policyChecks = cap.policies
    .map((p) => `    if not enforce_${p}(actor):\n        raise HTTPException(status_code=403, detail="Policy violation: ${p}")`)
    .join('\n');
  const entity = specs.entities.find((e) => cap.entities[0] && e.name === cap.entities[0]);
  const entityClass = entity ? snakeToPascal(entity.name) : 'object';
  const entityImport = entity ? `from ..entities.${entity.name} import ${entityClass}` : '';
  const invariantChecks = cap.invariants
    .map(
      (i) => `    violation = validate_${i}(result)  # type: ignore
    if violation is not None:
        raise HTTPException(status_code=422, detail=f"Invariant violation: {violation.message}")`,
    )
    .join('\n');

  return `"""
SCAFFOLD: capability:${cap.name}
Edit Zone: editable — generated once, safe to modify.
Source: system/capabilities.yaml

Module: ${cap.module}
Entities: ${cap.entities.join(', ') || '(none)'}
Policies: ${cap.policies.join(', ') || '(none)'}
Invariants: ${cap.invariants.join(', ') || '(none)'}
"""
from __future__ import annotations
from typing import Optional, Any
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

${entityImport}
${policyImports}
${invariantImports}


class ${snakeToPascal(cap.name)}Input(BaseModel):
${inputFields || '    pass'}


router = APIRouter()


@router.post("/${cap.name}")
async def ${handlerName}(payload: ${snakeToPascal(cap.name)}Input, actor: Optional[Any] = None) -> dict:
${policyChecks || '    # No policies declared'}
    # Implement business logic — must populate \`result\` with an entity instance.
    result: ${entityClass} = ${entityClass}.model_construct() if hasattr(${entityClass}, "model_construct") else ${entityClass}.__new__(${entityClass})  # type: ignore

${invariantChecks || '    # No invariants declared'}
    return result.model_dump() if hasattr(result, "model_dump") else {}
`;
}

function generateMain(specs: SystemSpecs): string {
  const capabilityImports = specs.capabilities
    .map((c) => `from .capabilities.${c.name} import router as ${c.name}_router`)
    .join('\n');
  const routerIncludes = specs.capabilities
    .map((c) => `app.include_router(${c.name}_router)`)
    .join('\n');
  return `"""Generated FastAPI entry point."""
from fastapi import FastAPI
${capabilityImports}

app = FastAPI(title="SysMARA Python scaffold")
${routerIncludes}
`;
}

const REQUIREMENTS = `fastapi>=0.110.0
pydantic>=2.6.0
uvicorn>=0.27.0
`;

export interface PythonGenerateOptions {
  outDir: string;
  overwrite?: boolean;
}

export interface PythonGenerateResult {
  written: string[];
  skipped: string[];
}

export function generatePython(specs: SystemSpecs, opts: PythonGenerateOptions): PythonGenerateResult {
  const root = opts.outDir;
  const dirs = [
    path.join(root, 'app'),
    path.join(root, 'app', 'entities'),
    path.join(root, 'app', 'invariants'),
    path.join(root, 'app', 'policies'),
    path.join(root, 'app', 'capabilities'),
  ];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });

  const written: string[] = [];
  const skipped: string[] = [];

  const writeFile = (rel: string, content: string): void => {
    const full = path.join(root, rel);
    if (fs.existsSync(full) && !opts.overwrite) {
      skipped.push(rel);
      return;
    }
    fs.writeFileSync(full, content, 'utf8');
    written.push(rel);
  };

  // __init__.py files so Python treats these as packages.
  for (const sub of ['app', 'app/entities', 'app/invariants', 'app/policies', 'app/capabilities']) {
    writeFile(path.join(sub, '__init__.py'), '');
  }

  for (const e of specs.entities) writeFile(`app/entities/${e.name}.py`, generateEntity(e));
  for (const inv of specs.invariants) writeFile(`app/invariants/${inv.name}.py`, generateInvariant(inv));
  for (const pol of specs.policies) writeFile(`app/policies/${pol.name}.py`, generatePolicy(pol));
  for (const cap of specs.capabilities) writeFile(`app/capabilities/${cap.name}.py`, generateCapability(cap, specs));
  writeFile('app/main.py', generateMain(specs));
  writeFile('requirements.txt', REQUIREMENTS);

  return { written, skipped };
}
