import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';
import { SimWorkerHost, type WorkerOutboundMessage } from '../src/worker.js';

describe('FlexSim des-core upgrades', () => {
  it('places rotary table pocket items on circular radius 0.83 and advances pockets on index', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Rotary', units: 'meters', seed: 1 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 2 },
          maxEntities: 3,
          pose: { position: [-2, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'rot',
          name: 'Rotary',
          kind: 'rotaryTable',
          stations: 6,
          indexTime: 1,
          dwellTime: { type: 'constant', value: 2 },
          pose: { position: [1, 0, 2], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [4, 0, 2], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'rot', kind: 'material' },
        { id: 'e2', from: 'rot', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    const engine = new SimEngine(doc);
    engine.runUntil(4.5);
    const rotaryEntities = engine.getActiveEntities().filter((e) => e.nodeId === 'rot');
    expect(rotaryEntities.length).toBeGreaterThanOrEqual(2);
    for (const entity of rotaryEntities) {
      const dist = Math.hypot(entity.position[0] - 1, entity.position[2] - 2);
      expect(dist).toBeCloseTo(0.83, 4);
      expect(entity.position[1]).toBeCloseTo(0.055, 4);
    }
    const coords = new Set(rotaryEntities.map((e) => `${e.position[0].toFixed(3)},${e.position[2].toFixed(3)}`));
    expect(coords.size).toBe(rotaryEntities.length);
  });

  it('stacks queue items in distinct non-overlapping grid slots', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Queue', units: 'meters', seed: 1 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 1 },
          maxEntities: 5,
          pose: { position: [-3, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q',
          name: 'Queue',
          kind: 'queue',
          capacity: 10,
          discipline: 'FIFO',
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'proc',
          name: 'Slow',
          kind: 'processor',
          processTime: { type: 'constant', value: 100 },
          pose: { position: [3, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'proc', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    const engine = new SimEngine(doc);
    engine.runUntil(4.5);
    const queued = engine.getActiveEntities().filter((e) => e.nodeId === 'q');
    expect(queued.length).toBeGreaterThanOrEqual(3);
    const positions = new Set(queued.map((e) => `${e.position[0].toFixed(3)},${e.position[2].toFixed(3)}`));
    expect(positions.size).toBe(queued.length);
  });

  it('routes across parallel outlets under roundRobin and shortestQueue policies and tracks resource KPIs', () => {
    const makeDoc = (routing: 'firstAvailable' | 'roundRobin' | 'shortestQueue'): SimModelDocument => ({
      schemaVersion: '1.0.0',
      metadata: { name: 'Parallel', units: 'meters', seed: 1 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 1 },
          maxEntities: 6,
          pose: { position: [-4, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q',
          name: 'Buffer',
          kind: 'queue',
          capacity: 20,
          discipline: 'FIFO',
          routing,
          pose: { position: [-2, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'p1',
          name: 'Machine 1',
          kind: 'processor',
          processTime: { type: 'constant', value: 5 },
          requiredResource: { poolId: 'op', quantity: 1 },
          pose: { position: [1, 0, -1.5], rotation: [0, 0, 0] },
        },
        {
          id: 'p2',
          name: 'Machine 2',
          kind: 'processor',
          processTime: { type: 'constant', value: 5 },
          requiredResource: { poolId: 'op', quantity: 1 },
          pose: { position: [1, 0, 1.5], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [4, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'p1', kind: 'material' },
        { id: 'e3', from: 'q', to: 'p2', kind: 'material' },
        { id: 'e4', from: 'p1', to: 'sink', kind: 'material' },
        { id: 'e5', from: 'p2', to: 'sink', kind: 'material' },
      ],
      resources: [{ id: 'op', name: 'Operators', capacity: 2 }],
      plcTags: [],
      experiments: [],
    });

    const rrEngine = new SimEngine(makeDoc('roundRobin'));
    rrEngine.runUntil(25);
    const rrKpi = rrEngine.getKpiSnapshot();
    expect(rrKpi.totalThroughput).toBe(6);
    expect(rrKpi.stations.p1.throughputCount).toBe(3);
    expect(rrKpi.stations.p2.throughputCount).toBe(3);
    expect(rrKpi.resources?.op.capacity).toBe(2);
    expect(rrKpi.resources?.op.utilization).toBeCloseTo((6 * 5) / (2 * 25), 5);

    const sqEngine = new SimEngine(makeDoc('shortestQueue'));
    sqEngine.runUntil(25);
    const sqKpi = sqEngine.getKpiSnapshot();
    expect(sqKpi.totalThroughput).toBe(6);
    expect(sqKpi.stations.p1.throughputCount).toBe(3);
    expect(sqKpi.stations.p2.throughputCount).toBe(3);
  });

  it('keeps SimWorkerHost in sync across FAST_FORWARD, STEP, START+tick, and RESET', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'WorkerSync', units: 'meters', seed: 1 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 10 }, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'proc', name: 'P', kind: 'processor', processTime: { type: 'constant', value: 5 }, pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'K', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'proc', kind: 'material' },
        { id: 'e2', from: 'proc', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    const sent: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost((msg) => sent.push(msg));
    host.handleMessage({ type: 'LOAD_MODEL', model: doc });
    host.handleMessage({ type: 'FAST_FORWARD', durationSec: 28_800 });

    const ffKpi = sent.filter((m) => m.type === 'KPI_SNAPSHOT').at(-1);
    expect(ffKpi?.type === 'KPI_SNAPSHOT' ? ffKpi.snapshot.simTime : 0).toBe(28_800);
    expect(ffKpi?.type === 'KPI_SNAPSHOT' ? ffKpi.snapshot.totalThroughput : 0).toBeGreaterThan(2000);

    host.handleMessage({ type: 'START', speed: 10, headless: true });
    host.tick(200);
    const afterStartKpi = sent.filter((m) => m.type === 'KPI_SNAPSHOT').at(-1);
    expect(afterStartKpi?.type === 'KPI_SNAPSHOT' ? afterStartKpi.snapshot.simTime : 0).toBeGreaterThan(28_800);

    host.handleMessage({ type: 'RESET' });
    host.handleMessage({ type: 'STEP' });
    const stepKpi = sent.filter((m) => m.type === 'KPI_SNAPSHOT').at(-1);
    expect(stepKpi?.type === 'KPI_SNAPSHOT' ? stepKpi.snapshot.simTime : -1).toBe(0);
  });
});
