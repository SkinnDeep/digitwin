import { describe, expect, it } from 'vitest';
import { sampleDistribution, SeededRng, type DistributionSpec } from '@digitwin/des-core';
import { fitDistributions, parseTimeStudyResponse, parseTimestampToSeconds } from '../src/timeStudyFitter.js';

describe('timeStudyFitter', () => {
  it('parses MM:SS / MM:SS.mmm timestamps and drops invalid non-positive intervals', () => {
    expect(parseTimestampToSeconds('01:12.500')).toBeCloseTo(72.5, 4);
    expect(parseTimestampToSeconds('00:01:05.25')).toBeCloseTo(65.25, 4);
    const items = parseTimeStudyResponse(
      JSON.stringify({
        intervals: [
          { phase: 'process', start: '00:05', end: '00:15' },
          { phase: 'delay', start: '00:20', end: '00:18' }, // invalid negative
        ],
      }),
    );
    expect(items).toHaveLength(1);
    expect(items[0].durationSec).toBeCloseTo(10, 4);
  });

  it('recovers synthetic Normal, Lognormal, Weibull, and Triangular parameters within 5%', () => {
    const sampleMany = (spec: DistributionSpec, seed: number) => {
      const rng = new SeededRng(seed);
      return Array.from({ length: 1500 }, () => sampleDistribution(spec, rng));
    };

    const normalFit = fitDistributions(sampleMany({ type: 'normal', mean: 20, stdDev: 2.5, min: 1 }, 11))
      .find((c) => c.spec.type === 'normal')!.spec as Extract<DistributionSpec, { type: 'normal' }>;
    expect(Math.abs(normalFit.mean - 20) / 20).toBeLessThan(0.05);
    expect(Math.abs(normalFit.stdDev - 2.5) / 2.5).toBeLessThan(0.05);

    const logFit = fitDistributions(sampleMany({ type: 'lognormal', mu: 2.0, sigma: 0.4 }, 22))
      .find((c) => c.spec.type === 'lognormal')!.spec as Extract<DistributionSpec, { type: 'lognormal' }>;
    expect(Math.abs(logFit.mu - 2.0) / 2.0).toBeLessThan(0.05);
    expect(Math.abs(logFit.sigma - 0.4) / 0.4).toBeLessThan(0.05);

    const weibFit = fitDistributions(sampleMany({ type: 'weibull', shape: 2.5, scale: 12 }, 33))
      .find((c) => c.spec.type === 'weibull')!.spec as Extract<DistributionSpec, { type: 'weibull' }>;
    expect(Math.abs(weibFit.shape - 2.5) / 2.5).toBeLessThan(0.05);
    expect(Math.abs(weibFit.scale - 12) / 12).toBeLessThan(0.05);

    const triFit = fitDistributions(sampleMany({ type: 'triangular', min: 5, mode: 10, max: 20 }, 44))
      .find((c) => c.spec.type === 'triangular')!.spec as Extract<DistributionSpec, { type: 'triangular' }>;
    expect(Math.abs(triFit.min - 5) / 5).toBeLessThan(0.05);
    expect(Math.abs(triFit.max - 20) / 20).toBeLessThan(0.05);
    expect(Math.abs(triFit.mode - 10) / 10).toBeLessThan(0.05);
  });
});
