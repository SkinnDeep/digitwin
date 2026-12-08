import type { ExperimentResult } from '@digitwin/des-core';
import type { ExperimentScenario, ScenarioOverride } from './scenarios.js';

export type ExperimentSummary = ExperimentResult['summary'];

export type OptimizerGoal = 'maxThroughput' | 'minLeadTime' | 'maxOee';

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
  const uniqueValues: number[] = [];
  for (const val of spec.values) {
    if (!Number.isFinite(val) || val <= 0) continue;
    const normalized =
      spec.targetKind === 'resourceCapacity' || spec.targetKind === 'queueCapacity'
        ? Math.max(1, Math.trunc(val))
        : Number(val.toFixed(4));
    if (!uniqueValues.includes(normalized)) {
      uniqueValues.push(normalized);
    }
  }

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

export function scoreExperimentResult(summary: ExperimentSummary, goal: OptimizerGoal): number {
  switch (goal) {
    case 'maxThroughput':
      return summary.throughput.mean;
    case 'minLeadTime':
      return -summary.meanLeadTime.mean;
    case 'maxOee':
      return summary.oee.mean;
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
