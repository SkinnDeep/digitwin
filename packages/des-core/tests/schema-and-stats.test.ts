import { describe, expect, it } from 'vitest';
import { StationStatsTracker } from '../src/stats.js';
import { validateModel } from '../src/validator.js';

const pose = { position: [0, 0, 0], rotation: [0, 0, 0] };
const logic = { id: 'l1', name: 'Decide', kind: 'logic', logicType: 'Decide', pose };
const queue = { id: 'q1', name: 'Queue', kind: 'queue', capacity: 2, discipline: 'FIFO', pose };
const processor = {
  id: 'p1', name: 'Processor', kind: 'processor', pose, processTime: { type: 'constant', value: 1 },
};
const edge = (id: string, from: string, to: string) => ({ id, from, to, kind: 'material' });
const model = {
  schemaVersion: '1.0.0',
  metadata: { name: 'Model', units: 'meters', seed: 1 },
  nodes: [],
  edges: [],
  resources: [],
  plcTags: [],
  experiments: [],
};

describe('validateModel', () => {
  it('reports duplicate IDs, dangling edges, and instantaneous cycles', () => {
    const res = validateModel({
      ...model,
      nodes: [logic, queue, { ...processor, id: logic.id }],
      edges: [edge('e1', 'l1', 'q1'), edge('e2', 'q1', 'l1'), edge('e3', 'l1', 'missing')],
      resources: [{ id: 'e2', name: 'Shared ID', capacity: 1 }],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.filter((error) => /duplicate/i.test(error))).toHaveLength(2);
      expect(res.errors).toEqual(expect.arrayContaining([
        expect.stringMatching(/missing/i),
        expect.stringMatching(/cycle/i),
      ]));
    }
  });

  it('permits cycles routed through a timed node', () => {
    const doc = {
      ...model,
      nodes: [logic, queue, processor],
      edges: [edge('e1', 'l1', 'q1'), edge('e2', 'q1', 'p1'), edge('e3', 'p1', 'l1')],
    };
    expect(validateModel(doc)).toEqual({ ok: true, value: doc });
  });

  it.each([
    null,
    { ...model, edges: null },
    { ...model, nodes: [null] },
    { ...model, nodes: [{ ...processor, pose: { position: [0], rotation: [0, 0, 0] } }] },
    { ...model, nodes: [{ ...processor, processTime: { type: 'empirical', samples: null } }] },
    { ...model, nodes: [{ ...processor, setupTime: { type: 'exponential', rate: 0 } }] },
    { ...model, nodes: [{ ...processor, reliability: { mtbf: {}, mttr: null } }] },
    { ...model, nodes: [{ ...processor, requiredResource: { poolId: 'missing', quantity: 1 } }] },
    { ...model, plcTags: [{ id: 'tag', simTarget: null }] },
  ])('returns an error for malformed input %#', (doc) => {
    expect(validateModel(doc)).toMatchObject({ ok: false, errors: expect.any(Array) });
  });
});

describe('StationStatsTracker', () => {
  it('conserves elapsed state time and leaves tracker history unchanged on snapshot', () => {
    const stats = new StationStatsTracker(['p1']);
    expect(stats.snapshot(0).oee).toBe(0);
    stats.setState('p1', 'setup', 2);
    stats.setState('p1', 'processing', 5);
    const early = stats.snapshot(8);
    stats.setState('p1', 'blocked', 9);
    const snap = stats.snapshot(10);
    expect(early.stations.p1.stateDurations.processing).toBe(3);
    const durations = snap.stations.p1.stateDurations;
    expect(Object.values(durations).reduce((sum, n) => sum + n, 0)).toBe(10);
    expect(durations.processing).toBe(4);
    expect(snap.stations.p1.utilization).toBe(0.4);
    expect(snap.stations.p1.availability).toBe(1);
  });

  it('counts station completions and sink departures separately', () => {
    const stats = new StationStatsTracker(['p1', '__proto__']);
    stats.updateWip('p1', 2);
    stats.updateWip('p1', -1);
    stats.recordStationDeparture('p1');
    stats.recordDeparture('__proto__', 4);
    const early = stats.snapshot(1);
    stats.recordDeparture('__proto__', 6);
    const snap = stats.snapshot(2);
    expect(early.leadTimeSamples).toEqual([4]);
    expect(snap.totalThroughput).toBe(2);
    expect(snap.totalWip).toBe(1);
    expect(snap.meanLeadTime).toBe(5);
    expect(snap.stations.p1.throughputCount).toBe(1);
    expect(snap.stations['__proto__'].throughputCount).toBe(2);
    expect(stats.getLeadTimeTotals()).toEqual({ count: 2, sum: 10 });
  });
});

describe('stats timestamps', () => {
  it('rejects stale and nonfinite times without changing the tracker', () => {
    const stats = new StationStatsTracker(['p1', 'p2']);
    stats.setState('p1', 'processing', 5);
    const saved = stats.snapshot(5);

    for (const now of [-1, 4, NaN, Infinity, -Infinity]) {
      expect(() => stats.setState('p2', 'processing', now)).toThrow(RangeError);
      expect(() => stats.setState('p1', 'processing', now)).toThrow(RangeError);
      expect(() => stats.snapshot(now)).toThrow(RangeError);
    }
    expect(stats.snapshot(5)).toEqual(saved);

    stats.setState('p2', 'setup', 5);
    const equalTime = stats.snapshot(5);
    expect(equalTime.stations.p2.state).toBe('setup');
    expect(equalTime.stations.p2.stateDurations.setup).toBe(0);
  });

  it('allows projection without advancing the state-transition clock', () => {
    const stats = new StationStatsTracker(['p1']);
    const projected = stats.snapshot(10);
    stats.setState('p1', 'processing', 5);
    expect(projected.stations.p1.stateDurations.idle).toBe(10);
    expect(stats.snapshot(6).stations.p1.stateDurations.processing).toBe(1);
  });
});
