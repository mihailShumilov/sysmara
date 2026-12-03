/**
 * Characterization tests pinning the cycle reports of every module-dependency
 * cycle detector (boundaries, spec validator, safety zone validator, AX302).
 */
import { describe, it, expect } from 'vitest';
import { detectModuleCycles } from '../../src/boundaries/index.js';
import { crossValidate } from '../../src/spec/validator.js';
import { checkBoundaryViolations } from '../../src/safety/zone-validator.js';
import { runDiagnostics } from '../../src/diagnostics/engine.js';
import type { ModuleSpec, SystemSpecs } from '../../src/types/index.js';

const mod = (name: string, deps: string[]): ModuleSpec => ({
  name,
  description: name,
  entities: [],
  capabilities: [],
  allowedDependencies: deps,
  forbiddenDependencies: [],
});

const specsOf = (modules: ModuleSpec[]): SystemSpecs => ({
  entities: [],
  capabilities: [],
  policies: [],
  invariants: [],
  modules,
  flows: [],
  safeEditZones: [],
  glossary: [],
});

const scenarios: Record<string, ModuleSpec[]> = {
  none: [mod('a', ['b']), mod('b', ['c']), mod('c', [])],
  two: [mod('a', ['b']), mod('b', ['a'])],
  three: [mod('a', ['b']), mod('b', ['c']), mod('c', ['a'])],
  self: [mod('a', ['a', 'b']), mod('b', [])],
  overlapping: [mod('users', ['workspaces', 'billing']), mod('workspaces', ['users']), mod('billing', ['users', 'workspaces'])],
  unknownAndDuplicateDeps: [mod('a', ['ghost', 'b', 'b']), mod('b', ['a', 'ghost'])],
  laterRoot: [mod('x', []), mod('c', ['d']), mod('d', ['e']), mod('e', ['c', 'd'])],
  duplicateModuleName: [mod('a', ['b']), mod('b', []), mod('b', ['a'])],
};

const expected: Record<string, { boundaries: string[][]; others: string[][] }> = {
  none: { boundaries: [], others: [] },
  two: { boundaries: [['a', 'b', 'a']], others: [['a', 'b', 'a']] },
  three: { boundaries: [['a', 'b', 'c', 'a']], others: [['a', 'b', 'c', 'a']] },
  self: { boundaries: [], others: [['a', 'a']] },
  overlapping: {
    boundaries: [['users', 'workspaces', 'users'], ['users', 'billing', 'users']],
    others: [['users', 'workspaces', 'users'], ['users', 'billing', 'users']],
  },
  unknownAndDuplicateDeps: { boundaries: [['a', 'b', 'a']], others: [['a', 'b', 'a']] },
  laterRoot: { boundaries: [['c', 'd', 'e', 'c'], ['d', 'e', 'd']], others: [['c', 'd', 'e', 'c'], ['d', 'e', 'd']] },
  duplicateModuleName: { boundaries: [['a', 'b', 'a']], others: [['a', 'b', 'a']] },
};

describe('module cycle detectors (characterization)', () => {
  for (const [name, modules] of Object.entries(scenarios)) {
    it(`scenario ${name}`, () => {
      const specs = specsOf(modules);
      const boundaries = detectModuleCycles(modules);
      const validator = crossValidate(specs).filter((d) => d.code === 'MODULE_DEPENDENCY_CYCLE');
      const zone = checkBoundaryViolations(modules, specs).filter((d) => d.code === 'BOUNDARY_CIRCULAR_DEP');
      const ax302 = runDiagnostics(specs).diagnostics.filter((d) => d.code === 'AX302');
      expect({ boundaries, validator, zone, ax302 }).toMatchSnapshot();
      expect(boundaries).toEqual(expected[name]?.boundaries);
      expect(validator.map((d) => d.message)).toEqual(
        expected[name]?.others.map((c) => `Module dependency cycle detected: ${c.join(' -> ')}`),
      );
      expect(zone.map((d) => d.message)).toEqual(
        expected[name]?.others.map((c) => `Circular module dependency detected: ${c.join(' -> ')}`),
      );
      expect(ax302.map((d) => d.message)).toEqual(
        expected[name]?.others.map((c) => `Circular module dependency detected: ${c.join(' → ')}`),
      );
    });
  }
});
