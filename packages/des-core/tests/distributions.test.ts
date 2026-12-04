import { describe, expect, it } from 'vitest';
import { sampleDistribution, validateDistribution, type DistributionSpec } from '../src/distributions.js';
import { SeededRng } from '../src/rng.js';

describe('distributions', () => {
  it('rejects invalid distribution parameters', () => {
    const invalid: DistributionSpec[] = [
      { type: 'constant', value: Infinity },
      { type: 'normal', mean: NaN, stdDev: 1 },
      { type: 'normal', mean: 5, stdDev: -1 },
      { type: 'normal', mean: 5, stdDev: 1, min: -Infinity },
      { type: 'lognormal', mu: 1, sigma: 0 },
      { type: 'weibull', shape: 0, scale: 10 },
      { type: 'exponential', rate: 0 },
      { type: 'triangular', min: 10, mode: 2, max: 8 },
      { type: 'triangular', min: 2, mode: 9, max: 8 },
      { type: 'uniform', min: 5, max: 2 },
      { type: 'empirical', samples: [] },
      { type: 'empirical', samples: [1, NaN] },
    ];

    for (const spec of invalid) {
      expect(validateDistribution(spec)).not.toBeNull();
      expect(() => sampleDistribution(spec, new SeededRng(1))).toThrow();
    }
  });

  const meanCases: { spec: DistributionSpec; mean: number }[] = [
    { spec: { type: 'exponential', rate: 0.5 }, mean: 2 },
    { spec: { type: 'triangular', min: 2, mode: 5, max: 11 }, mean: 6 },
    { spec: { type: 'uniform', min: 3, max: 9 }, mean: 6 },
    { spec: { type: 'normal', mean: 10, stdDev: 2, min: 0 }, mean: 10 },
    { spec: { type: 'lognormal', mu: 0, sigma: 0.5 }, mean: Math.exp(0.125) },
    { spec: { type: 'weibull', shape: 2, scale: 3 }, mean: 3 * Math.sqrt(Math.PI) / 2 },
    { spec: { type: 'empirical', samples: [-1, 2, 8] }, mean: 3 },
  ];

  it.each(meanCases)('matches the $spec.type mean within 2% over 50,000 draws', ({ spec, mean }) => {
    const rng = new SeededRng(777);
    let sum = 0;
    for (let i = 0; i < 50_000; i++) {
      const value = sampleDistribution(spec, rng);
      expect(Number.isFinite(value)).toBe(true);
      sum += value;
    }
    expect(Math.abs(sum / 50_000 - mean) / mean).toBeLessThan(0.02);
  });

  it('preserves negative samples and clamps a normal only when a minimum is supplied', () => {
    const normal = { type: 'normal', mean: -10, stdDev: 1 } as const;
    expect(sampleDistribution(normal, new SeededRng(1))).toBeLessThan(-5);
    expect(sampleDistribution({ ...normal, min: -5 }, new SeededRng(1))).toBe(-5);
    expect(sampleDistribution({ type: 'constant', value: -2 }, new SeededRng(1))).toBe(-2);
    expect(sampleDistribution({ type: 'empirical', samples: [-3] }, new SeededRng(1))).toBe(-3);
  });
});
