/**
 * Complexity guards for the spec-derived stages: wiring, diagnostics,
 * compilation and scaffolding must stay linear in the spec size. Each guard
 * compares the time at n and 4n (see tests/helpers/scaling.ts), so it does
 * not depend on the machine's speed.
 */

import { describe, it, expect } from 'vitest';
import { buildWiring } from '../../src/model/wiring.js';
import { runDiagnostics } from '../../src/diagnostics/engine.js';
import { compileCapabilities } from '../../src/compiler/capability-compiler.js';
import { scaffoldSpecs } from '../../src/scaffold/scaffolder.js';
import { scalingRatio, LINEAR_SCALING_BOUND } from '../helpers/scaling.js';
import { syntheticSpecs } from '../helpers/synthetic-specs.js';

describe('complexity guards (t(4n) / t(n), best of 5 interleaved)', () => {
  it('buildWiring is linear (association resolution uses one entity index)', () => {
    const ratio = scalingRatio((n) => {
      const specs = syntheticSpecs(n);
      return () => buildWiring(specs);
    }, 300);
    expect(ratio).toBeLessThan(LINEAR_SCALING_BOUND);
  });

  it('runDiagnostics is linear (capabilities are resolved once per run)', () => {
    const ratio = scalingRatio((n) => {
      const specs = syntheticSpecs(n);
      return () => runDiagnostics(specs);
    }, 300);
    expect(ratio).toBeLessThan(LINEAR_SCALING_BOUND);
  });

  it('compileCapabilities is linear (metadata indexes are built once)', () => {
    const ratio = scalingRatio((n) => {
      const specs = syntheticSpecs(n);
      return () => compileCapabilities(specs);
    }, 150);
    expect(ratio).toBeLessThan(LINEAR_SCALING_BOUND);
  });

  it('scaffoldSpecs is linear (one name index per run, also across modules)', () => {
    const ratio = scalingRatio((n) => {
      const specs = syntheticSpecs(n);
      return () => scaffoldSpecs(specs, { implement: true, version: '0.0.0' });
    }, 150);
    expect(ratio).toBeLessThan(LINEAR_SCALING_BOUND);
  });

  it('the synthetic workload resolves associations to their owners', () => {
    const wiring = buildWiring(syntheticSpecs(2));
    const tag = wiring.capabilities.find((w) => w.capability === 'tag_post1');
    expect(tag?.entity).toBe('post1');
    expect(tag?.linkEntity).toBe('post1_tag1');
    const untag = wiring.capabilities.find((w) => w.capability === 'untag_post0');
    expect(untag?.entity).toBe('post0');
    expect(untag?.linkEntity).toBe('post0_tag0');
  });
});
