import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';
import { PoseBufferWriter } from '../src/telemetry.js';
import { validateModel } from '../src/validator.js';
import { SimWorkerHost, type WorkerOutboundMessage } from '../src/worker.js';

describe('Wave 2 DES core capabilities', () => {
  it('dispatches mobile AGV transporters with transit delay, mid-transit interpolation, and WIP conservation', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'AGV Dispatch', units: 'meters', seed: 1 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 1 },
          maxEntities: 3,
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q1',
          name: 'Pickup Buffer',
          kind: 'queue',
          capacity: 10,
          discipline: 'FIFO',
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q2',
          name: 'Dropoff Buffer',
          kind: 'queue',
          capacity: 10,
          discipline: 'FIFO',
          pose: { position: [10, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [12, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q1', kind: 'material' },
        { id: 'e2', from: 'q1', to: 'q2', kind: 'material', transportPoolId: 'agvs' },
        { id: 'e3', from: 'q2', to: 'sink', kind: 'material' },
      ],
      resources: [
        {
          id: 'agvs',
          name: 'AGV Fleet',
          capacity: 1,
          mobile: true,
          vehicleKind: 'agv',
          speed: 2,
          loadTime: 0.5,
          unloadTime: 0.5,
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);

    const engine = new SimEngine(doc);
    // At t=0, entity 1 arrives at src -> q1 and dispatches AGV (load 0.5s + 10m/2m/s = 5s + unload 0.5s = 6.0s).
    // At t=3.0s, AGV is halfway (x ~= 5.0m) carrying entity 1.
    engine.runUntil(3.0);
    const transporters = engine.getTransporters();
    expect(transporters).toHaveLength(1);
    expect(transporters[0].busy).toBe(true);
    expect(transporters[0].vehicleKind).toBe('agv');
    expect(transporters[0].carryingEntityId).toBeDefined();
    expect(transporters[0].position[0]).toBeGreaterThan(2);
    expect(transporters[0].position[0]).toBeLessThan(8);

    const carried = engine.getActiveEntities().find((e) => e.entityId === transporters[0].carryingEntityId);
    expect(carried).toBeDefined();
    expect(carried!.position[0]).toBeCloseTo(transporters[0].position[0], 3);
    expect(carried!.position[2]).toBeCloseTo(transporters[0].position[2], 3);

    // Let all 3 entities finish transferring to sink
    engine.runUntil(40);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(3);
    expect(kpi.totalWip).toBe(0);
    expect(kpi.resources?.agvs.utilization ?? 0).toBeGreaterThan(0);

    // PoseBufferWriter encodes transporter pose cleanly
    const encoded = new PoseBufferWriter().writeTransporters(transporters);
    expect(encoded.length).toBe(8);
    expect(encoded[0]).toBe(transporters[0].vehicleId);
  });

  it('places items across 3D (bay, level, slot) rack coordinates and releases after dwellTime', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Rack Test', units: 'meters', seed: 2 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 0.5 },
          maxEntities: 6,
          pose: { position: [-4, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'rack',
          name: 'Storage Rack',
          kind: 'rack',
          bays: 2,
          levels: 2,
          slotsPerBay: 2,
          dwellTime: { type: 'constant', value: 10 },
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [4, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'rack', kind: 'material' },
        { id: 'e2', from: 'rack', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    engine.runUntil(4.0);
    const stored = engine.getActiveEntities().filter((e) => e.nodeId === 'rack');
    expect(stored).toHaveLength(6);

    // Verify unique 3D slot coordinates and at least 2 distinct levels (elevation y) or bays (x)
    const coordKeys = new Set(
      stored.map((e) => `${e.position[0].toFixed(3)},${e.position[1].toFixed(3)},${e.position[2].toFixed(3)}`),
    );
    expect(coordKeys.size).toBe(6);
    const distinctY = new Set(stored.map((e) => e.position[1].toFixed(3)));
    expect(distinctY.size).toBeGreaterThanOrEqual(2);

    engine.runUntil(20);
    expect(engine.getKpiSnapshot().totalThroughput).toBe(6);
    expect(engine.getKpiSnapshot().totalWip).toBe(0);
  });

  it('samples source skuMix, charges changeoverOnly setup on SKU switch, and filters edges by entityTypes', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Multi-SKU Changeover', units: 'meters', seed: 42 },
      nodes: [
        {
          id: 'src',
          name: 'SKU Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 5 },
          maxEntities: 20,
          skuMix: [
            { entityType: 'SKU-A', weight: 1 },
            { entityType: 'SKU-B', weight: 1 },
          ],
          pose: { position: [-4, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'pack',
          name: 'Packer',
          kind: 'processor',
          processTime: { type: 'constant', value: 2 },
          setupTime: { type: 'constant', value: 3 },
          changeoverOnly: true,
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sinkA',
          name: 'Sink A',
          kind: 'sink',
          pose: { position: [4, 0, -2], rotation: [0, 0, 0] },
        },
        {
          id: 'sinkB',
          name: 'Sink B',
          kind: 'sink',
          pose: { position: [4, 0, 2], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'pack', kind: 'material' },
        { id: 'eA', from: 'pack', to: 'sinkA', kind: 'material', entityTypes: ['SKU-A'] },
        { id: 'eB', from: 'pack', to: 'sinkB', kind: 'material', entityTypes: ['SKU-B'] },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    engine.runUntil(120);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(20);
    expect(kpi.stations.sinkA.throughputCount).toBeGreaterThan(0);
    expect(kpi.stations.sinkB.throughputCount).toBeGreaterThan(0);
    expect(kpi.stations.sinkA.throughputCount + kpi.stations.sinkB.throughputCount).toBe(20);
    // Setup duration > 0 (switch occurred) and < 20 * 3 = 60 (repeat SKU runs skipped setup)
    expect(kpi.stations.pack.stateDurations.setup).toBeGreaterThan(0);
    expect(kpi.stations.pack.stateDurations.setup).toBeLessThan(60);
  });

  it('caps event trace ring buffer at 150 entries and emits TRANSPORTER_FRAME + EVENT_TRACE from SimWorkerHost', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Worker Wave 2', units: 'meters', seed: 7 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 1 },
          maxEntities: 100,
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q1',
          name: 'Queue 1',
          kind: 'queue',
          capacity: 50,
          discipline: 'FIFO',
          pose: { position: [2, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'rack',
          name: 'Rack',
          kind: 'rack',
          bays: 5,
          levels: 3,
          slotsPerBay: 4,
          dwellTime: { type: 'constant', value: 1 },
          pose: { position: [8, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [12, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q1', kind: 'material' },
        { id: 'e2', from: 'q1', to: 'rack', kind: 'material', transportPoolId: 'forklifts' },
        { id: 'e3', from: 'rack', to: 'sink', kind: 'material' },
      ],
      resources: [
        {
          id: 'forklifts',
          name: 'Forklifts',
          capacity: 2,
          mobile: true,
          vehicleKind: 'forklift',
          speed: 3,
          loadTime: 0.4,
          unloadTime: 0.4,
          pose: { position: [5, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      plcTags: [],
      experiments: [],
    };

    const engine = new SimEngine(doc);
    engine.runUntil(200);
    const trace = engine.getEventTrace();
    expect(trace.length).toBeGreaterThan(0);
    expect(trace.length).toBeLessThanOrEqual(150);

    const messages: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost((msg) => messages.push(msg));
    host.handleMessage({ type: 'LOAD_MODEL', model: doc });
    host.handleMessage({ type: 'FAST_FORWARD', durationSec: 30 });

    const transporterFrames = messages.filter((m) => m.type === 'TRANSPORTER_FRAME');
    const eventTraces = messages.filter((m) => m.type === 'EVENT_TRACE');
    expect(transporterFrames.length).toBeGreaterThan(0);
    expect(eventTraces.length).toBeGreaterThan(0);
    const latestTrace = eventTraces.at(-1);
    expect(latestTrace?.type === 'EVENT_TRACE' ? latestTrace.entries.length : 0).toBeGreaterThan(0);
  });
});
