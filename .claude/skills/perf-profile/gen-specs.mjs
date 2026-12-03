#!/usr/bin/env node
// Generate a synthetic, diagnostics-clean SysMARA spec set of a given size.
// Usage: node gen-specs.mjs <capabilityCount> <outDir>
// Shape: ~capabilityCount/5 entities, ~capabilityCount/50 modules (chain deps),
// one policy + one invariant per entity. Deterministic (no randomness).
// Every capability declares an explicit, unique route (`/c/<name>`, plus `/:id`
// for record operations), so the workload has no AX701 route collisions and
// `runDiagnostics` reports zero diagnostics.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const n = Number(process.argv[2] ?? 100);
const out = process.argv[3];
if (!out || !Number.isInteger(n) || n < 5) {
  console.error('usage: node gen-specs.mjs <capabilityCount >= 5> <outDir>');
  process.exit(1);
}
const nEnt = Math.max(1, Math.floor(n / 5));
const nMod = Math.max(1, Math.floor(n / 50));
const pad = (i) => String(i).padStart(5, '0');
const mod = (i) => `mod_${pad(i % nMod)}`;
const ent = (i) => `entity_${pad(i)}`;
const verbs = ['create', 'get', 'update', 'delete', 'list'];
const methods = { create: 'POST', get: 'GET', update: 'PUT', delete: 'DELETE', list: 'GET' };
const recordVerbs = new Set(['get', 'update', 'delete']);

const entities = [], capabilities = [], policies = [], invariants = [];
const modules = Array.from({ length: nMod }, (_, m) => ({
  name: `mod_${pad(m)}`, description: `Synthetic module ${m}`,
  entities: [], capabilities: [],
  allowedDependencies: m > 0 ? [`mod_${pad(m - 1)}`] : [], forbiddenDependencies: [],
}));
for (let e = 0; e < nEnt; e++) {
  const m = e % nMod;
  entities.push({
    name: ent(e), description: `Synthetic entity ${e}`, module: mod(e),
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'title', type: 'string', required: true, constraints: [{ type: 'maxLength', value: 200 }] },
      { name: 'amount', type: 'number', required: false },
    ],
    invariants: [`inv_${pad(e)}`],
  });
  modules[m].entities.push(ent(e));
  invariants.push({ name: `inv_${pad(e)}`, description: 'title not empty', entity: ent(e),
    rule: 'title.length > 0', severity: 'error', enforcement: 'runtime' });
  policies.push({ name: `pol_${pad(e)}`, description: 'owner access', actor: 'user',
    capabilities: [], conditions: [{ field: 'role', operator: 'has_role', value: 'member' }], effect: 'allow' });
}
for (let c = 0; c < n; c++) {
  const e = c % nEnt;
  const verb = verbs[c % verbs.length];
  const name = `${verb}_${ent(e)}_${pad(c)}`;
  const route = { method: methods[verb], path: `/c/${name}${recordVerbs.has(verb) ? '/:id' : ''}` };
  capabilities.push({ name, description: `Synthetic capability ${c}`, module: mod(e), route,
    entities: [ent(e)], input: [{ name: 'title', type: 'string', required: true }],
    output: [{ name: 'result', type: ent(e), required: true }],
    policies: [`pol_${pad(e)}`], invariants: [`inv_${pad(e)}`] });
  modules[e % nMod].capabilities.push(name);
  policies[e].capabilities.push(name);
}
const sys = join(out, 'system');
mkdirSync(sys, { recursive: true });
// JSON is valid YAML 1.2, so no yaml dependency is needed.
const w = (f, key, v) => writeFileSync(join(sys, f), JSON.stringify({ [key]: v }, null, 1));
w('entities.yaml', 'entities', entities);
w('capabilities.yaml', 'capabilities', capabilities);
w('policies.yaml', 'policies', policies);
w('invariants.yaml', 'invariants', invariants);
w('modules.yaml', 'modules', modules);
w('flows.yaml', 'flows', []);
w('safe-edit-zones.yaml', 'safeEditZones', []);
w('glossary.yaml', 'glossary', []);
writeFileSync(join(out, 'sysmara.config.yaml'),
  `name: synthetic-${n}\nversion: 0.0.0\nspecDir: ./system\nappDir: ./app\nframeworkDir: ./.framework\ngeneratedDir: ./app/generated\nport: 3000\nhost: 127.0.0.1\nlogLevel: error\n`);
console.log(`wrote ${n} capabilities, ${nEnt} entities, ${nMod} modules -> ${out}`);
