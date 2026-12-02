import { describe, it, expect } from 'vitest';
import * as legacy from '../../src/diagnostics/path-glob.js';
import * as shared from '../../src/shared/path-glob.js';

describe('diagnostics/path-glob re-export', () => {
  it('re-exports the shared path-glob helpers', () => {
    expect(legacy.matchesGlob).toBe(shared.matchesGlob);
    expect(legacy.normalizePath).toBe(shared.normalizePath);
    expect(legacy.joinNormalized).toBe(shared.joinNormalized);
    expect(legacy.globToRegExp).toBe(shared.globToRegExp);
    expect(legacy.isGlob).toBe(shared.isGlob);
  });
});
