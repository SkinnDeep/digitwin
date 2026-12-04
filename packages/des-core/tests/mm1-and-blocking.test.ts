// packages/des-core/tests/mm1-and-blocking.test.ts
import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';

describe('SimEngine M/M/1 & Queue Blocking', () => {
  it('converges to M/M/1 theoretical utilization (0.80) and wait time (4.0) within 2%', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'MM1', units: 'meters', seed: 101 },
      nodes: [
        { id: 'src', name: 'Source', kind: 'source', interarrival: { type: 'exponential', rate: 0.8 }, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'q', name: 'Queue', kind: 'queue', capacity: 1_000_000, discipline: 'FIFO', pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'proc', name: 'Server', kind: 'processor', processTime: { type: 'exponential', rate: 1.0 }, pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'Sink', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'proc', kind: 'material' },
        { id: 'e3', from: 'proc', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    engine.runUntil(10_000); // warm-up
    const warmSnap = engine.getKpiSnapshot();
    const warmThroughput = warmSnap.totalThroughput;
    const warmLead = engine.getLeadTimeTotals();

    engine.runUntil(110_000);
    const endSnap = engine.getKpiSnapshot();
    const util = (endSnap.stations['proc'].stateDurations.processing - warmSnap.stations['proc'].stateDurations.processing) / 100_000;
    const endLead = engine.getLeadTimeTotals();
    const meanSojourn = (endLead.sum - warmLead.sum) / (endLead.count - warmLead.count);
    const meanWait = meanSojourn - 1.0;

    expect(endSnap.totalThroughput - warmThroughput).toBeGreaterThan(75_000);
    expect(Math.abs(util - 0.8) / 0.8).toBeLessThan(0.02);
    expect(Math.abs(meanWait - 4.0) / 4.0).toBeLessThan(0.02);

    engine.reset();
    engine.runUntil(110_000);
    expect(engine.getKpiSnapshot()).toEqual(endSnap);
  });

  it('never loses entities or goes negative WIP when finite queue blocks and unblocks', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'FiniteQueue', units: 'meters', seed: 5 },
      nodes: [
        { id: 'src', name: 'Src', kind: 'source', interarrival: { type: 'constant', value: 1 }, maxEntities: 20, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'q', name: 'Q', kind: 'queue', capacity: 2, discipline: 'FIFO', pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'p', name: 'P', kind: 'processor', processTime: { type: 'constant', value: 5 }, pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
        { id: 's', name: 'S', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'p', kind: 'material' },
        { id: 'e3', from: 'p', to: 's', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    while (engine.step()) {
      const kpi = engine.getKpiSnapshot();
      expect(kpi.totalWip).toBeGreaterThanOrEqual(0);
      expect(kpi.totalWip).toBe(engine.getActiveEntities().length);
      expect(kpi.totalThroughput + kpi.totalWip).toBe(
        kpi.stations.src.throughputCount + kpi.stations.src.wipCount,
      );
      expect(kpi.stations['q'].wipCount).toBeLessThanOrEqual(2);
    }
    expect(engine.getKpiSnapshot().totalThroughput).toBe(20);
    expect(engine.getKpiSnapshot().totalWip).toBe(0);
  });
});

const nodePose: SimModelDocument['nodes'][number]['pose'] = { position: [0, 0, 0], rotation: [0, 0, 0] };

it('holds a shared resource through setup and processing, then releases it when output blocks', () => {
  const model: SimModelDocument = {
    schemaVersion: '1.0.0',
    metadata: { name: 'Shared operator', units: 'meters', seed: 5 },
    nodes: [
      { id: 'a', name: 'A', kind: 'source', maxEntities: 1, interarrival: { type: 'constant', value: 1 }, pose: nodePose },
      { id: 'b', name: 'B', kind: 'source', maxEntities: 1, interarrival: { type: 'constant', value: 1 }, pose: nodePose },
      {
        id: 'p1', name: 'P1', kind: 'processor', pose: nodePose,
        setupTime: { type: 'constant', value: 2 }, processTime: { type: 'constant', value: 3 },
        requiredResource: { poolId: 'operator', quantity: 1 },
      },
      {
        id: 'p2', name: 'P2', kind: 'processor', pose: nodePose,
        processTime: { type: 'constant', value: 1 }, requiredResource: { poolId: 'operator', quantity: 1 },
      },
      { id: 'q', name: 'Q', kind: 'queue', capacity: 0, discipline: 'FIFO', pose: nodePose },
      { id: 'out', name: 'Out', kind: 'sink', pose: nodePose },
    ],
    edges: [
      { id: 'a-p1', from: 'a', to: 'p1', kind: 'material' },
      { id: 'b-p2', from: 'b', to: 'p2', kind: 'material' },
      { id: 'p1-q', from: 'p1', to: 'q', kind: 'material' },
      { id: 'p2-out', from: 'p2', to: 'out', kind: 'material' },
    ],
    resources: [{ id: 'operator', name: 'Operator', capacity: 1 }],
    plcTags: [],
    experiments: [],
  };
  const engine = new SimEngine(model);
  engine.runUntil(0);
  let kpi = engine.getKpiSnapshot();
  expect(kpi.stations.p1.state).toBe('setup');
  expect(kpi.stations.p2.state).toBe('idle');
  expect(kpi.totalWip).toBe(2);

  engine.runUntil(5);
  kpi = engine.getKpiSnapshot();
  expect(kpi.stations.p1.state).toBe('blocked');
  expect(kpi.stations.p1.stateDurations).toMatchObject({ setup: 2, processing: 3 });
  expect(kpi.stations.p2.state).toBe('processing');

  engine.runUntil(6);
  kpi = engine.getKpiSnapshot();
  expect(kpi.totalThroughput).toBe(1);
  expect(kpi.totalWip).toBe(1);
  expect(engine.getActiveEntities()[0].nodeId).toBe('p1');
});

function zeroTimeModel(interarrival: Extract<SimModelDocument['nodes'][number], { kind: 'source' }>['interarrival']): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Zero-time work', units: 'meters', seed: 5 },
    nodes: [
      { id: 'src', name: 'Source', kind: 'source', interarrival, pose: nodePose },
      { id: 'p1', name: 'P1', kind: 'processor', processTime: { type: 'constant', value: 0 }, pose: nodePose },
      { id: 'p2', name: 'P2', kind: 'processor', processTime: { type: 'constant', value: 0 }, pose: nodePose },
      { id: 'out', name: 'Out', kind: 'sink', pose: nodePose },
    ],
    edges: [
      { id: 'src-p1', from: 'src', to: 'p1', kind: 'material' },
      { id: 'p1-p2', from: 'p1', to: 'p2', kind: 'material' },
      { id: 'p2-out', from: 'p2', to: 'out', kind: 'material' },
    ],
    resources: [],
    plcTags: [],
    experiments: [],
  };
}

it('diagnoses a zero-time processor cycle across successive step calls', () => {
  const model = zeroTimeModel({ type: 'constant', value: 1 });
  model.edges[2].to = 'p1';
  const engine = new SimEngine(model);
  expect(() => {
    for (let steps = 0; steps < 100_001; steps++) engine.step();
  }).toThrow(/same-timestamp operation limit.*time 0.*p[12]/);
  expect(() => engine.step()).toThrow(/same-timestamp operation limit/);
  engine.reset();
  expect(engine.step()).toBe(true);
});

it('bounds runUntil for an unbounded source whose interarrival samples underflow to zero', () => {
  const engine = new SimEngine(zeroTimeModel({ type: 'lognormal', mu: -1000, sigma: 1 }));
  const step = engine.step.bind(engine);
  let calls = 0;
  engine.step = () => {
    if (++calls > 100_000) throw new Error('Test step budget exhausted');
    return step();
  };

  expect(() => engine.runUntil(1)).toThrow(/same-timestamp operation limit.*time 0/);
});

it('finishes ordinary finite same-timestamp work and replays after reset', () => {
  const model = zeroTimeModel({ type: 'constant', value: 0 });
  const source = model.nodes[0];
  if (source.kind !== 'source') throw new Error('Expected source fixture');
  source.maxEntities = 20;
  const engine = new SimEngine(model);
  engine.runUntil(0);
  const kpi = engine.getKpiSnapshot();
  expect(kpi.totalThroughput).toBe(20);
  expect(kpi.totalWip).toBe(0);
  engine.reset();
  engine.runUntil(0);
  expect(engine.getKpiSnapshot()).toEqual(kpi);
});

it('allows zero interarrival when processor backpressure advances the clock', () => {
  const model = zeroTimeModel({ type: 'constant', value: 0 });
  const processor = model.nodes[1];
  if (processor.kind !== 'processor') throw new Error('Expected processor fixture');
  processor.processTime = { type: 'constant', value: 1 };
  const engine = new SimEngine(model);

  engine.runUntil(3);
  const kpi = engine.getKpiSnapshot();
  expect(kpi.totalThroughput).toBe(3);
  expect(kpi.stations.src.state).toBe('blocked');
  expect(kpi.totalWip).toBe(2);
});
