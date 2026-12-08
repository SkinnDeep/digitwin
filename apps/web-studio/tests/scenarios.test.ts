import { describe, expect, it } from 'vitest';
import { runExperiment, validateModel } from '@digitwin/des-core';
import {
  buildSweepCandidates,
  rankOptimizationResults,
  scoreExperimentResult,
} from '../src/dashboard/optimizer.js';
import { applyScenarioToDocument } from '../src/dashboard/scenarios.js';
import { createParallelCncShopModel } from '../src/templates/modelLibrary.js';

describe('What-if scenario overrides', () => {
  it('applies resourceCapacity, processTimeScale, conveyorSpeed, and queueCapacity immutably', () => {
    const baseline = createParallelCncShopModel();
    const modified = applyScenarioToDocument(baseline, {
      id: 's1',
      name: 'Boost All',
      overrides: [
        { kind: 'resourceCapacity', targetId: 'operator-pool', value: 3 },
        { kind: 'processTimeScale', targetId: 'cnc-mill-1', value: 0.75 },
        { kind: 'conveyorSpeed', targetId: 'cnc-out-conv', value: 1.5 },
        { kind: 'queueCapacity', targetId: 'cnc-queue', value: 30 },
      ],
    });

    expect(validateModel(modified).ok).toBe(true);
    expect(modified.resources[0]?.capacity).toBe(3);
    expect(baseline.resources[0]?.capacity).toBe(2);

    const mill1 = modified.nodes.find((n) => n.id === 'cnc-mill-1');
    expect(mill1?.kind === 'processor' && mill1.processTime.type === 'triangular' ? mill1.processTime.mode : 0).toBeCloseTo(17 * 0.75, 5);

    const conv = modified.nodes.find((n) => n.id === 'cnc-out-conv');
    expect(conv?.kind === 'conveyor' ? conv.speed : 0).toBe(1.5);

    const queue = modified.nodes.find((n) => n.id === 'cnc-queue');
    expect(queue?.kind === 'queue' ? queue.capacity : 0).toBe(30);
  });

  it('builds deduplicated parameter sweep candidates and ranks results by goal', () => {
    const baseline = createParallelCncShopModel();
    const candidates = buildSweepCandidates({
      targetKind: 'resourceCapacity',
      targetId: 'operator-pool',
      values: [1, 2, 2, 3, -1],
      replications: 2,
      runDuration: 3600,
      warmupDuration: 300,
    });
    expect(candidates.map((c) => c.overrides[0]!.value)).toEqual([1, 2, 3]);

    const results = candidates.map((scenario) => {
      const modDoc = applyScenarioToDocument(baseline, scenario);
      const result = runExperiment(modDoc, {
        id: scenario.id,
        name: scenario.name,
        replications: 2,
        warmupDuration: 300,
        runDuration: 3600,
        baseSeed: 7,
      });
      return { scenario, result };
    });

    const rankedTp = rankOptimizationResults(results, 'maxThroughput');
    expect(rankedTp).toHaveLength(3);
    expect(rankedTp[0]!.rank).toBe(1);
    expect(rankedTp[0]!.score).toBeGreaterThanOrEqual(rankedTp[1]!.score);
    expect(rankedTp[1]!.score).toBeGreaterThanOrEqual(rankedTp[2]!.score);

    const rankedLt = rankOptimizationResults(results, 'minLeadTime');
    expect(scoreExperimentResult(rankedLt[0]!.result.summary, 'minLeadTime')).toBeGreaterThanOrEqual(
      scoreExperimentResult(rankedLt[2]!.result.summary, 'minLeadTime'),
    );
  });
});
