import { describe, it, expect } from 'vitest';
import { parseTemperatureFlag, parseMaxTokensFlag } from '../../src/cli/commands/benchmark.js';

describe('benchmark CLI decoding flags', () => {
  it('parses --temperature', () => {
    expect(parseTemperatureFlag(undefined)).toBeUndefined();
    expect(parseTemperatureFlag('0')).toBe(0);
    expect(parseTemperatureFlag('0.7')).toBe(0.7);
    expect(parseTemperatureFlag('omit')).toBeNull();
    expect(() => parseTemperatureFlag('hot')).toThrow();
    expect(() => parseTemperatureFlag('3')).toThrow();
  });

  it('parses --max-tokens', () => {
    expect(parseMaxTokensFlag(undefined)).toBeUndefined();
    expect(parseMaxTokensFlag('8000')).toBe(8000);
    expect(() => parseMaxTokensFlag('0')).toThrow();
    expect(() => parseMaxTokensFlag('1.5')).toThrow();
  });
});
