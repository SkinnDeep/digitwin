import exponentialQuantile from '@stdlib/stats-base-dists-exponential-quantile';
import lognormalQuantile from '@stdlib/stats-base-dists-lognormal-quantile';
import normalQuantile from '@stdlib/stats-base-dists-normal-quantile';
import triangularQuantile from '@stdlib/stats-base-dists-triangular-quantile';
import uniformQuantile from '@stdlib/stats-base-dists-uniform-quantile';
import weibullQuantile from '@stdlib/stats-base-dists-weibull-quantile';
import type { SeededRng } from './rng.js';

export type DistributionSpec =
  | { type: 'constant'; value: number }
  | { type: 'normal'; mean: number; stdDev: number; min?: number }
  | { type: 'lognormal'; mu: number; sigma: number }
  | { type: 'weibull'; shape: number; scale: number }
  | { type: 'triangular'; min: number; mode: number; max: number }
  | { type: 'exponential'; rate: number }
  | { type: 'uniform'; min: number; max: number }
  | { type: 'empirical'; samples: number[] };

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function validateDistribution(spec: DistributionSpec): string | null {
  switch (spec.type) {
    case 'constant':
      return Number.isFinite(spec.value) ? null : 'Constant value must be finite';
    case 'normal':
      if (!Number.isFinite(spec.mean)) return 'Normal mean must be finite';
      if (!isPositiveFinite(spec.stdDev)) return 'Normal stdDev must be positive and finite';
      if (spec.min !== undefined && !Number.isFinite(spec.min)) return 'Normal min must be finite';
      return null;
    case 'lognormal':
      if (!Number.isFinite(spec.mu)) return 'Lognormal mu must be finite';
      return isPositiveFinite(spec.sigma) ? null : 'Lognormal sigma must be positive and finite';
    case 'weibull':
      if (!isPositiveFinite(spec.shape)) return 'Weibull shape must be positive and finite';
      return isPositiveFinite(spec.scale) ? null : 'Weibull scale must be positive and finite';
    case 'triangular':
      if (!Number.isFinite(spec.min) || !Number.isFinite(spec.max) || spec.min >= spec.max) {
        return 'Triangular bounds must be finite with min < max';
      }
      return Number.isFinite(spec.mode) && spec.mode >= spec.min && spec.mode <= spec.max
        ? null
        : 'Triangular mode must be finite and within [min, max]';
    case 'exponential':
      return isPositiveFinite(spec.rate) ? null : 'Exponential rate must be positive and finite';
    case 'uniform':
      return Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min < spec.max
        ? null
        : 'Uniform bounds must be finite with min < max';
    case 'empirical':
      if (spec.samples.length === 0) return 'Empirical samples must be non-empty';
      for (const sample of spec.samples) {
        if (!Number.isFinite(sample)) return 'Empirical samples must all be finite';
      }
      return null;
    default:
      return 'Unknown distribution type';
  }
}

export function sampleDistribution(spec: DistributionSpec, rng: SeededRng): number {
  const error = validateDistribution(spec);
  if (error !== null) throw new RangeError(error);

  switch (spec.type) {
    case 'constant':
      return spec.value;
    case 'normal': {
      const sample = normalQuantile(rng.nextFloat(), spec.mean, spec.stdDev);
      return spec.min === undefined ? sample : Math.max(sample, spec.min);
    }
    case 'lognormal':
      return lognormalQuantile(rng.nextFloat(), spec.mu, spec.sigma);
    case 'weibull':
      return weibullQuantile(rng.nextFloat(), spec.shape, spec.scale);
    case 'triangular':
      return triangularQuantile(rng.nextFloat(), spec.min, spec.max, spec.mode);
    case 'exponential':
      return exponentialQuantile(rng.nextFloat(), spec.rate);
    case 'uniform':
      return uniformQuantile(rng.nextFloat(), spec.min, spec.max);
    case 'empirical':
      return spec.samples[rng.nextInt(0, spec.samples.length)];
  }
}
