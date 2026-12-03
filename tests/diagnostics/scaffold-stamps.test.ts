import { describe, it, expect } from 'vitest';
import { checkScaffoldStamps } from '../../src/diagnostics/index.js';
import { stampPredates, SCAFFOLD_LAYOUT_VERSION, UPGRADE_GUIDE_URL } from '../../src/shared/scaffold-stamp.js';

const stamped = (version: string): string => `// Edit Zone: editable\n// Scaffolded-By: @sysmara/core@${version}\nexport {};\n`;

describe('stampPredates', () => {
  it.each([
    ['0.8.9', '0.9.0', true],
    ['0.9.0', '0.9.0', false],
    ['0.9.0-0', '0.9.0', false],
    ['0.9.1', '0.9.0', false],
    ['1.0.0', '0.9.0', false],
    ['0.10.0', '0.9.0', false],
    ['v0.8.0', '0.9.0', true],
    ['unknown', '0.9.0', false],
  ])('%s predates %s: %s', (version, layout, expected) => {
    expect(stampPredates(version, layout)).toBe(expected);
  });

  it('defaults to the current layout version', () => {
    expect(SCAFFOLD_LAYOUT_VERSION).toBe('0.9.0');
    expect(stampPredates('0.8.0')).toBe(true);
  });
});

describe('checkScaffoldStamps (AX505)', () => {
  it('reports unstamped and older files as warnings, in input order', () => {
    const diagnostics = checkScaffoldStamps([
      { path: 'app/capabilities/a.ts', content: 'export {};\n' },
      { path: 'app/capabilities/b.ts', content: stamped('0.9.0') },
      { path: 'app/server.ts', content: stamped('0.8.1') },
    ]);
    expect(diagnostics.map((d) => [d.code, d.severity, d.path, d.source])).toEqual([
      ['AX505', 'warning', 'app/capabilities/a.ts', 'scaffold'],
      ['AX505', 'warning', 'app/server.ts', 'scaffold'],
    ]);
    expect(diagnostics[0]?.message).toBe(
      "Editable file 'app/capabilities/a.ts' has no Scaffolded-By stamp (scaffolded before @sysmara/core 0.9.0); the current scaffold layout is 0.9.0",
    );
    expect(diagnostics[1]?.message).toBe("Editable file 'app/server.ts' was scaffolded by @sysmara/core@0.8.1; the current scaffold layout is 0.9.0");
    expect(diagnostics[1]?.suggestion).toContain(UPGRADE_GUIDE_URL);
  });

  it('accepts current, newer and prerelease stamps', () => {
    expect(checkScaffoldStamps([
      { path: 'a.ts', content: stamped('0.9.0') },
      { path: 'b.ts', content: stamped('0.9.0-0') },
      { path: 'c.ts', content: stamped('1.2.0') },
    ])).toEqual([]);
  });

  it('compares against a given layout version', () => {
    expect(checkScaffoldStamps([{ path: 'a.ts', content: stamped('0.9.0') }], '1.0.0')).toHaveLength(1);
  });
});
