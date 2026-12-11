import { describe, expect, it } from 'vitest';
import {
  buildModelObstacles,
  computeAStarPath,
  polylineLength,
  samplePolyline,
} from '../src/pathfinder.js';
import { runExperiment } from '../src/experimenter.js';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';
import { validateModel } from '../src/validator.js';

describe('Wave 3 DES core upgrades', () => {
  it('routes mobile AGVs around floor barriers via A*, tracks distanceMeters/deliveries, and computes +X heading yaw', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'A* Barrier Avoidance', units: 'meters', seed: 11 },
      navigation: {
        enableAStar: true,
        gridResolution: 0.5,
        barriers: [{ id: 'wall-1', name: 'Safety Wall', x: 5, z: 0, width: 1.5, depth: 3.0 }],
      },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 2 },
          maxEntities: 3,
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q1',
          name: 'Pickup',
          kind: 'queue',
          capacity: 10,
          discipline: 'FIFO',
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'q2',
          name: 'Dropoff',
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

    const obstacles = buildModelObstacles(doc, new Set(['q1', 'q2']));
    const path = computeAStarPath([0, 0], [10, 0], obstacles, 0.5);
    expect(path.length).toBeGreaterThan(2);
    expect(polylineLength(path)).toBeGreaterThan(10.4);
    expect(path.some(([, z]) => Math.abs(z) > 1.0)).toBe(true);

    // +X forward check: traveling +Z has yaw = atan2(-1, 0) = -PI/2; traveling +X has yaw = 0
    expect(samplePolyline([[0, 0], [5, 0]], 2).yaw).toBeCloseTo(0, 5);
    expect(samplePolyline([[0, 0], [0, 5]], 2).yaw).toBeCloseTo(-Math.PI / 2, 5);

    const engine = new SimEngine(doc);
    engine.runUntil(40);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(3);
    expect(kpi.resources?.agvs.deliveries).toBe(3);
    expect(kpi.resources?.agvs.distanceMeters).toBeGreaterThan(30);
  });

  it('processes entities concurrently across multi-server stations and drains queues cleanly', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Multi-Server Pack Wall', units: 'meters', seed: 3 },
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
          id: 'q',
          name: 'Buffer',
          kind: 'queue',
          capacity: 20,
          discipline: 'FIFO',
          pose: { position: [-2, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'wall',
          name: '3-Station Pack Wall',
          kind: 'processor',
          servers: 3,
          processTime: { type: 'constant', value: 10 },
          pose: { position: [1, 0, 0], rotation: [0, 0, 0] },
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
        { id: 'e2', from: 'q', to: 'wall', kind: 'material' },
        { id: 'e3', from: 'wall', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    // 6 items with arrival gap 0.5s across 3 servers (10s each): first 3 finish by 11.1s, all 6 finish by 21.5s
    engine.runUntil(12);
    expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
    engine.runUntil(25);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(6);
    expect(kpi.totalWip).toBe(0);
    // 6 items * 10s = 60 server-seconds across 3 * 25s = 75 capacity-seconds -> 0.80
    expect(kpi.stations.wall.utilization).toBeCloseTo(60 / (3 * 25), 3);
  });

  it('dispatches RUSH SKUs ahead of STD in skuPriority queues and computes financials + SKU breakdowns', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Priority & Financials', units: 'meters', seed: 5 },
      economics: {
        currency: 'USD',
        unitRevenue: 15,
        skuRevenue: { RUSH: 40, STD: 15 },
        holdingCostPerUnitHr: 2,
        energyCostPerKwh: 0.2,
      },
      nodes: [
        {
          id: 'src-std',
          name: 'Std Arrivals',
          kind: 'source',
          interarrival: { type: 'constant', value: 1 },
          maxEntities: 3,
          entityType: 'STD',
          pose: { position: [-4, 0, -1], rotation: [0, 0, 0] },
        },
        {
          id: 'src-rush',
          name: 'Rush Arrivals',
          kind: 'source',
          interarrival: { type: 'constant', value: 2 },
          maxEntities: 1,
          entityType: 'RUSH',
          pose: { position: [-4, 0, 1], rotation: [0, 0, 0] },
        },
        {
          id: 'q',
          name: 'Priority Stage',
          kind: 'queue',
          capacity: 20,
          discipline: 'skuPriority',
          prioritySkus: ['RUSH'],
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'proc',
          name: 'Station',
          kind: 'processor',
          processTime: { type: 'constant', value: 10 },
          costPerHour: 36,
          powerKw: 10,
          pose: { position: [3, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Sink',
          kind: 'sink',
          pose: { position: [6, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src-std', to: 'q', kind: 'material' },
        { id: 'e2', from: 'src-rush', to: 'q', kind: 'material' },
        { id: 'e3', from: 'q', to: 'proc', kind: 'material' },
        { id: 'e4', from: 'proc', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    // At t=0: STD #1 starts processing (until t=10), RUSH arrives at t=0 after STD or before t=10.
    // Even if STD #2 arrived before RUSH, by t=22 the first 2 completions will be STD #1 and RUSH!
    engine.runUntil(22);
    const midSnap = engine.getKpiSnapshot();
    expect(midSnap.totalThroughput).toBe(2);
    expect(midSnap.skuStats?.RUSH?.count).toBe(1);

    engine.runUntil(45);
    const finalSnap = engine.getKpiSnapshot();
    expect(finalSnap.totalThroughput).toBe(4);
    expect(finalSnap.skuStats?.RUSH?.revenue).toBe(40);
    expect(finalSnap.skuStats?.STD?.revenue).toBe(45);
    expect(finalSnap.financials?.totalRevenue).toBe(85);
    expect(finalSnap.financials?.equipmentCost).toBeCloseTo(36 * (45 / 3600), 2);
    expect(finalSnap.financials?.energyKwh).toBeCloseTo(10 * (40 / 3600), 2);
    expect(finalSnap.financials?.netProfit).toBeLessThan(85);

    const exp = runExperiment(doc, {
      id: 'exp-fin',
      name: 'Fin Exp',
      replications: 2,
      warmupDuration: 0,
      runDuration: 45,
      baseSeed: 5,
    });
    expect(exp.summary.netProfit?.mean).toBeDefined();
    expect(exp.summary.costPerUnit?.mean).toBeGreaterThan(0);
  });
});
