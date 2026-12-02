import { describe, it, expect } from 'vitest';
import { validateEditZones, checkBoundaryViolations } from '../../src/safety/zone-validator.js';
import type {
  SafeEditZoneSpec,
  GeneratedManifest,
  ModuleSpec,
  SystemSpecs,
} from '../../src/types/index.js';

function makeManifest(files: GeneratedManifest['files'] = []): GeneratedManifest {
  return { generatedAt: '2025-01-01T00:00:00Z', files };
}

function makeSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    entities: [],
    capabilities: [],
    policies: [],
    invariants: [],
    modules: [],
    flows: [],
    safeEditZones: [],
    glossary: [],
    ...overrides,
  };
}

type ManifestEntry = GeneratedManifest['files'][number];

function entry(path: string, zone: ManifestEntry['zone']): ManifestEntry {
  return { path, source: 'capability:create_user', zone, checksum: 'abc', regenerable: true };
}

/** Zones written by `sysmara init`. */
const INIT_ZONES: SafeEditZoneSpec[] = [
  { path: 'app/generated/**', zone: 'generated' },
  { path: 'app/capabilities/**', zone: 'editable' },
  { path: 'app/protected/**', zone: 'protected' },
  { path: 'system/**', zone: 'editable' },
];

describe('validateEditZones', () => {
  // Manifest paths are relative to generatedDir (default app/generated);
  // zone paths are project-root-relative.
  it('returns no violations when an exact zone matches the resolved manifest path', () => {
    const zones: SafeEditZoneSpec[] = [{ path: 'app/generated/handler.ts', zone: 'generated' }];
    const violations = validateEditZones(zones, makeManifest([entry('handler.ts', 'generated')]));
    expect(violations).toHaveLength(0);
  });

  it('detects zone mismatch between manifest and an exact safe-edit-zone', () => {
    const zones: SafeEditZoneSpec[] = [{ path: 'app/generated/handler.ts', zone: 'protected' }];
    const violations = validateEditZones(zones, makeManifest([entry('handler.ts', 'editable')]));
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]?.path).toBe('app/generated/handler.ts');
    expect(violations[0]?.violation).toContain('editable');
  });

  it('detects manifest entries without zone declarations', () => {
    const violations = validateEditZones([], makeManifest([entry('handler.ts', 'generated')]));
    expect(violations).toEqual([
      expect.objectContaining({
        path: 'app/generated/handler.ts',
        violation: expect.stringContaining('no corresponding'),
      }),
    ]);
  });

  it('reports no violations for a fresh compiler manifest under the init zones', () => {
    const manifest = makeManifest([
      entry('routes/create_user.ts', 'generated'),
      entry('tests/create_user.test.ts', 'editable'),
      entry('metadata/create_user.json', 'generated'),
    ]);
    expect(validateEditZones(INIT_ZONES, manifest)).toEqual([]);
  });

  it('matches globs against manifest paths resolved under a custom generatedDir', () => {
    const manifest = makeManifest([entry('routes/create_user.ts', 'generated')]);
    expect(validateEditZones(INIT_ZONES, manifest, { generatedDir: './build/gen/' })).toEqual([
      expect.objectContaining({ path: 'build/gen/routes/create_user.ts' }),
    ]);
    const zones: SafeEditZoneSpec[] = [{ path: 'build/gen/**', zone: 'generated' }];
    expect(validateEditZones(zones, manifest, { generatedDir: './build/gen/' })).toEqual([]);
  });

  it('flags editable manifest files covered by a protected glob', () => {
    const zones: SafeEditZoneSpec[] = [{ path: 'app/generated/routes/*.ts', zone: 'protected' }];
    const violations = validateEditZones(zones, makeManifest([
      entry('routes/create_user.ts', 'editable'),
      entry('routes/delete_user.ts', 'protected'),
    ]));
    expect(violations).toEqual([
      {
        path: 'app/generated/routes/create_user.ts',
        expectedZone: 'protected',
        violation: 'Protected path "app/generated/routes/*.ts" covers "app/generated/routes/create_user.ts", which is editable in generated manifest',
      },
    ]);
  });

  it('does not treat a glob zone type as an exact zone for every covered file', () => {
    const zones: SafeEditZoneSpec[] = [{ path: 'app/generated/**', zone: 'generated' }];
    const violations = validateEditZones(zones, makeManifest([entry('tests/x.test.ts', 'editable')]));
    expect(violations).toEqual([]);
  });
});

describe('checkBoundaryViolations', () => {
  it('returns no diagnostics for valid boundaries', () => {
    const modules: ModuleSpec[] = [
      { name: 'users', description: 'Users', entities: ['user'], capabilities: ['create_user'], allowedDependencies: [], forbiddenDependencies: [] },
    ];
    const specs = makeSpecs({
      modules,
      entities: [{ name: 'user', description: 'User', fields: [], module: 'users' }],
      capabilities: [{
        name: 'create_user', description: 'Create', module: 'users',
        entities: ['user'], input: [], output: [], policies: [], invariants: [],
      }],
    });
    const diags = checkBoundaryViolations(modules, specs);
    expect(diags).toHaveLength(0);
  });

  it('detects forbidden dependency conflict', () => {
    const modules: ModuleSpec[] = [
      { name: 'users', description: 'Users', entities: [], capabilities: [], allowedDependencies: ['billing'], forbiddenDependencies: ['billing'] },
      { name: 'billing', description: 'Billing', entities: [], capabilities: [], allowedDependencies: [], forbiddenDependencies: [] },
    ];
    const specs = makeSpecs({ modules });
    const diags = checkBoundaryViolations(modules, specs);
    expect(diags.some((d) => d.code === 'BOUNDARY_FORBIDDEN_DEP')).toBe(true);
  });

  it('detects cross-module entity access', () => {
    const modules: ModuleSpec[] = [
      { name: 'users', description: 'Users', entities: ['user'], capabilities: [], allowedDependencies: [], forbiddenDependencies: [] },
      { name: 'billing', description: 'Billing', entities: [], capabilities: ['charge_user'], allowedDependencies: [], forbiddenDependencies: [] },
    ];
    const specs = makeSpecs({
      modules,
      entities: [{ name: 'user', description: 'User', fields: [], module: 'users' }],
      capabilities: [{
        name: 'charge_user', description: 'Charge', module: 'billing',
        entities: ['user'], input: [], output: [], policies: [], invariants: [],
      }],
    });
    const diags = checkBoundaryViolations(modules, specs);
    expect(diags.some((d) => d.code === 'BOUNDARY_CROSS_MODULE_ENTITY')).toBe(true);
  });
});
