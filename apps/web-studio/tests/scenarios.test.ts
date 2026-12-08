import { describe, expect, it } from 'vitest';
import { validateModel } from '@digitwin/des-core';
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
});
