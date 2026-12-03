import { describe, it, expect } from 'vitest';
import { readScaffoldStamp, scaffoldStamp, stampScaffold } from '../../src/shared/scaffold-stamp.js';
import { readPackageVersion } from '../../src/shared/package-version.js';
import { readPackageVersion as cliReadPackageVersion } from '../../src/cli/version.js';

const BANNER = `// ====
// SCAFFOLD: capability:x
// Edit Zone: editable — generated once, safe to modify
// Source: system/capabilities.yaml
// ====

export const x = 1;
`;

describe('scaffold stamp', () => {
  it('renders the stamp line for a version', () => {
    expect(scaffoldStamp('0.9.0')).toBe('// Scaffolded-By: @sysmara/core@0.9.0');
  });

  it('goes right after the Edit Zone line of the banner', () => {
    const stamped = stampScaffold(BANNER, '0.9.0');
    expect(stamped.split('\n').slice(2, 4)).toEqual([
      '// Edit Zone: editable — generated once, safe to modify',
      '// Scaffolded-By: @sysmara/core@0.9.0',
    ]);
    expect(readScaffoldStamp(stamped)).toBe('0.9.0');
  });

  it('is the first line of a file without a banner', () => {
    expect(stampScaffold('export {};\n', '1.0.0')).toBe('// Scaffolded-By: @sysmara/core@1.0.0\nexport {};\n');
  });

  it('is added once', () => {
    const once = stampScaffold(BANNER, '0.9.0');
    expect(stampScaffold(once, '1.0.0')).toBe(once);
  });

  it('reads null for an unstamped file, and prerelease versions', () => {
    expect(readScaffoldStamp(BANNER)).toBeNull();
    expect(readScaffoldStamp('// Scaffolded-By: @sysmara/core@0.9.0-rc.1\n')).toBe('0.9.0-rc.1');
    expect(readScaffoldStamp('// Scaffolded-By: @other/pkg@1.0.0\n')).toBeNull();
  });

  it('the CLI version and the stamp version come from the same package.json', () => {
    expect(cliReadPackageVersion).toBe(readPackageVersion);
  });
});
