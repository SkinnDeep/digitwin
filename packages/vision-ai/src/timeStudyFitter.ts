import normalCdf from '@stdlib/stats-base-dists-normal-cdf';
import lognormalCdf from '@stdlib/stats-base-dists-lognormal-cdf';
import weibullCdf from '@stdlib/stats-base-dists-weibull-cdf';
import triangularCdf from '@stdlib/stats-base-dists-triangular-cdf';
import type { DistributionSpec } from '@digitwin/des-core';
import type { GeminiVisionClient } from './geminiClient.js';

export type TimeStudyPhase = 'load' | 'process' | 'transfer' | 'delay';

export interface TimeStudyInterval {
  id: string;
  phase: TimeStudyPhase;
  startSec: number;
  endSec: number;
  durationSec: number;
  excluded: boolean;
}

export interface FittedDistributionCandidate {
  spec: DistributionSpec;
  ksStatistic: number;
}

const VALID_PHASES = new Set<TimeStudyPhase>(['load', 'process', 'transfer', 'delay']);

export function parseTimestampToSeconds(ts: string): number {
  const trimmed = ts.trim();
  if (!trimmed) {
    throw new Error('Timestamp cannot be empty');
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) {
    throw new Error(`Invalid timestamp format: '${ts}'`);
  }
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new Error(`Invalid timestamp numeric value: '${ts}'`);
  }
  if (parts.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export function parseTimeStudyResponse(rawJson: string): TimeStudyInterval[] {
  const parsed = JSON.parse(stripCodeFences(rawJson)) as { intervals?: unknown };
  if (!parsed || !Array.isArray(parsed.intervals)) {
    return [];
  }

  const results: TimeStudyInterval[] = [];
  for (const item of parsed.intervals) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    let startSec: number;
    let endSec: number;
    try {
      startSec =
        typeof rec.start === 'number'
          ? rec.start
          : parseTimestampToSeconds(String(rec.start ?? ''));
      endSec =
        typeof rec.end === 'number'
          ? rec.end
          : parseTimestampToSeconds(String(rec.end ?? ''));
    } catch {
      continue;
    }

    const durationSec = endSec - startSec;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      continue;
    }

    const rawPhase = typeof rec.phase === 'string' ? rec.phase.trim().toLowerCase() : 'process';
    const phase: TimeStudyPhase = VALID_PHASES.has(rawPhase as TimeStudyPhase)
      ? (rawPhase as TimeStudyPhase)
      : 'process';

    results.push({
      id: `i${results.length + 1}`,
      phase,
      startSec,
      endSec,
      durationSec,
      excluded: false,
    });
  }

  return results;
}

function computeKsStatistic(sortedSamples: number[], cdf: (x: number) => number): number {
  const n = sortedSamples.length;
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    const f = cdf(sortedSamples[i]);
    const dPlus = Math.abs((i + 1) / n - f);
    const dMinus = Math.abs(f - i / n);
    if (dPlus > maxDiff) maxDiff = dPlus;
    if (dMinus > maxDiff) maxDiff = dMinus;
  }
  return maxDiff;
}

function fitWeibullMle(positive: number[]): { shape: number; scale: number } {
  const n = positive.length;
  const lnX = positive.map((x) => Math.log(x));
  const meanLnX = lnX.reduce((sum, v) => sum + v, 0) / n;

  let k = 1.5;
  for (let iter = 0; iter < 30; iter++) {
    let sumXk = 0;
    let sumXkLn = 0;
    let sumXkLn2 = 0;
    for (let i = 0; i < n; i++) {
      const l = lnX[i];
      const xk = Math.exp(Math.min(500, Math.max(-500, k * l)));
      sumXk += xk;
      sumXkLn += xk * l;
      sumXkLn2 += xk * l * l;
    }
    if (sumXk <= 0) break;
    const ratio = sumXkLn / sumXk;
    const g = ratio - 1 / k - meanLnX;
    const gPrime = (sumXkLn2 * sumXk - sumXkLn * sumXkLn) / (sumXk * sumXk) + 1 / (k * k);
    if (!Number.isFinite(gPrime) || Math.abs(gPrime) < 1e-12) break;
    const nextK = Math.min(100, Math.max(0.05, k - g / gPrime));
    if (Math.abs(nextK - k) < 1e-7) {
      k = nextK;
      break;
    }
    k = nextK;
  }

  let sumXk = 0;
  for (let i = 0; i < n; i++) {
    sumXk += Math.pow(positive[i], k);
  }
  const scale = Math.pow(sumXk / n, 1 / k);
  return { shape: k, scale };
}

export function fitDistributions(samples: number[]): FittedDistributionCandidate[] {
  const finite = samples.filter((x) => Number.isFinite(x));
  if (finite.length < 2) {
    throw new RangeError('At least 2 finite samples are required to fit distributions.');
  }

  const sorted = [...finite].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  const variance = sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1);
  const stdDev = Math.max(1e-6, Math.sqrt(variance));

  const candidates: FittedDistributionCandidate[] = [];

  // 1. Normal
  const normalSpec: DistributionSpec = {
    type: 'normal',
    mean,
    stdDev,
    min: Math.max(0, sorted[0]),
  };
  candidates.push({
    spec: normalSpec,
    ksStatistic: computeKsStatistic(sorted, (x) => normalCdf(x, mean, stdDev)),
  });

  // 2. Triangular (order statistics + method of moments)
  const triMin = sorted[0];
  const triMax = sorted[n - 1] > triMin ? sorted[n - 1] : triMin + 1e-3;
  const triMode = Math.min(triMax, Math.max(triMin, 3 * mean - triMin - triMax));
  const triSpec: DistributionSpec = {
    type: 'triangular',
    min: triMin,
    mode: triMode,
    max: triMax,
  };
  candidates.push({
    spec: triSpec,
    ksStatistic: computeKsStatistic(sorted, (x) => triangularCdf(x, triMin, triMax, triMode)),
  });

  // 3 & 4. Lognormal & Weibull (strictly positive samples)
  const positive = sorted.filter((x) => x > 0);
  if (positive.length >= 2) {
    const lnX = positive.map((x) => Math.log(x));
    const mu = lnX.reduce((s, v) => s + v, 0) / positive.length;
    const lnVar = lnX.reduce((s, v) => s + (v - mu) ** 2, 0) / Math.max(1, positive.length - 1);
    const sigma = Math.max(1e-6, Math.sqrt(lnVar));
    const logSpec: DistributionSpec = { type: 'lognormal', mu, sigma };
    candidates.push({
      spec: logSpec,
      ksStatistic: computeKsStatistic(positive, (x) => lognormalCdf(x, mu, sigma)),
    });

    const { shape, scale } = fitWeibullMle(positive);
    const weibSpec: DistributionSpec = { type: 'weibull', shape, scale };
    candidates.push({
      spec: weibSpec,
      ksStatistic: computeKsStatistic(positive, (x) => weibullCdf(x, shape, scale)),
    });
  }

  candidates.sort((a, b) => a.ksStatistic - b.ksStatistic);
  return candidates;
}

export const TIME_STUDY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intervals: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          phase: { type: 'STRING', enum: ['load', 'process', 'transfer', 'delay'] },
          start: { type: 'STRING' },
          end: { type: 'STRING' },
        },
        required: ['phase', 'start', 'end'],
      },
    },
  },
  required: ['intervals'],
} as const;

export async function extractTimeStudyFromVideo(
  videoBytes: Uint8Array,
  mimeType: string,
  client: GeminiVisionClient,
  options?: { fps?: number },
): Promise<TimeStudyInterval[]> {
  const fpsHint = options?.fps ? ` Sample at approximately ${options.fps} fps.` : '';
  const prompt =
    `Perform a manufacturing time-study on this video. Return each observed work-cycle phase (load, process, transfer, delay) with start and end timestamps in MM:SS.mmm format.${fpsHint}`;
  const rawJson = await client.requestStructuredJson(
    [prompt, { bytes: videoBytes, mimeType }],
    TIME_STUDY_SCHEMA,
  );
  return parseTimeStudyResponse(rawJson);
}
