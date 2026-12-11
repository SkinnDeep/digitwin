import type { ExperimentResult } from '@digitwin/des-core';
import type { ExperimentScenario, ScenarioOverride } from './scenarios.js';

export type ExperimentSummary = ExperimentResult['summary'];

export type OptimizerGoal = 'maxThroughput' | 'minLeadTime' | 'maxOee' | 'maxProfit' | 'minCostPerUnit';

export interface SweepSpec {
  targetKind: ScenarioOverride['kind'];
  targetId: string;
  values: number[];
  replications: number;
  runDuration: number;
  warmupDuration: number;
}

export interface RankedOptimizationCandidate {
  scenario: ExperimentScenario;
  result: ExperimentResult;
  score: number;
  rank: number;
}

export function buildSweepCandidates(spec: SweepSpec): ExperimentScenario[] {
  const uniqueValues = normalizeSweepValues(spec.targetKind, spec.values);
  return uniqueValues.map((value, idx) => ({
    id: `sweep-${idx + 1}`,
    name: `${spec.targetId} = ${value}`,
    overrides: [
      {
        kind: spec.targetKind,
        targetId: spec.targetId,
        value,
      },
    ],
  }));
}

function normalizeSweepValues(kind: ScenarioOverride['kind'], values: number[]): number[] {
  const uniqueValues: number[] = [];
  for (const val of values) {
    if (!Number.isFinite(val) || val <= 0) continue;
    const normalized =
      kind === 'resourceCapacity' || kind === 'queueCapacity'
        ? Math.max(1, Math.trunc(val))
        : Number(val.toFixed(4));
    if (!uniqueValues.includes(normalized)) {
      uniqueValues.push(normalized);
    }
  }
  return uniqueValues;
}

const MAX_GRID_CANDIDATES = 25;

export function buildGridSweepCandidates(
  primary: SweepSpec,
  secondary?: SweepSpec,
): ExperimentScenario[] {
  if (!secondary || !secondary.targetId) {
    return buildSweepCandidates(primary).slice(0, MAX_GRID_CANDIDATES);
  }
  const valsA = normalizeSweepValues(primary.targetKind, primary.values);
  const valsB = normalizeSweepValues(secondary.targetKind, secondary.values);
  if (valsB.length === 0) {
    return buildSweepCandidates(primary).slice(0, MAX_GRID_CANDIDATES);
  }
  const out: ExperimentScenario[] = [];
  for (const a of valsA) {
    for (const b of valsB) {
      if (out.length >= MAX_GRID_CANDIDATES) break;
      out.push({
        id: `doe-${out.length + 1}`,
        name: `${primary.targetId}=${a} × ${secondary.targetId}=${b}`,
        overrides: [
          { kind: primary.targetKind, targetId: primary.targetId, value: a },
          { kind: secondary.targetKind, targetId: secondary.targetId, value: b },
        ],
      });
    }
  }
  return out;
}

export function scoreExperimentResult(summary: ExperimentSummary, goal: OptimizerGoal): number {
  switch (goal) {
    case 'maxThroughput':
      return summary.throughput.mean;
    case 'minLeadTime':
      return -summary.meanLeadTime.mean;
    case 'maxOee':
      return summary.oee.mean;
    case 'maxProfit':
      return summary.netProfit?.mean ?? summary.throughput.mean;
    case 'minCostPerUnit':
      return -(summary.costPerUnit?.mean ?? summary.meanLeadTime.mean);
  }
}

export function rankOptimizationResults(
  entries: ReadonlyArray<{ scenario: ExperimentScenario; result: ExperimentResult }>,
  goal: OptimizerGoal,
): RankedOptimizationCandidate[] {
  const scored = entries.map((entry) => ({
    scenario: entry.scenario,
    result: entry.result,
    score: scoreExperimentResult(entry.result.summary, goal),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}
