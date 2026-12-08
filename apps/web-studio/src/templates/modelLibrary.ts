import type { Pose3D, SimModelDocument } from '@digitwin/des-core';
import { createManufacturingWorkcellModel } from './manufacturingWorkcell.js';

export interface ModelTemplate {
  id: string;
  name: string;
  description: string;
  create: () => SimModelDocument;
}

function pose(x: number, z = 0): Pose3D {
  return { position: [x, 0, z], rotation: [0, 0, 0] };
}

export function createParallelCncShopModel(): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Parallel CNC Job Shop', units: 'meters', seed: 7 },
    nodes: [
      {
        id: 'cnc-src',
        name: 'Raw Billet Feed',
        kind: 'source',
        pose: pose(-7.5, 0),
        flowPosition: { x: 0, y: 120 },
        interarrival: { type: 'exponential', rate: 1 / 6.5 },
        entityType: 'Billet',
      },
      {
        id: 'cnc-queue',
        name: 'Staging Buffer',
        kind: 'queue',
        pose: pose(-4.5, 0),
        flowPosition: { x: 200, y: 120 },
        capacity: 20,
        discipline: 'FIFO',
        routing: 'shortestQueue',
      },
      {
        id: 'cnc-mill-1',
        name: 'CNC Mill 1',
        kind: 'processor',
        pose: pose(-1, -2.2),
        flowPosition: { x: 420, y: 0 },
        processTime: { type: 'triangular', min: 14, mode: 17, max: 22 },
        setupTime: { type: 'constant', value: 1.5 },
        requiredResource: { poolId: 'operator-pool', quantity: 1 },
        reliability: {
          mtbf: { type: 'exponential', rate: 1 / 2400 },
          mttr: { type: 'constant', value: 45 },
          preemptActive: true,
        },
      },
      {
        id: 'cnc-mill-2',
        name: 'CNC Mill 2',
        kind: 'processor',
        pose: pose(-1, 0),
        flowPosition: { x: 420, y: 120 },
        processTime: { type: 'triangular', min: 14, mode: 17, max: 22 },
        setupTime: { type: 'constant', value: 1.5 },
        requiredResource: { poolId: 'operator-pool', quantity: 1 },
        reliability: {
          mtbf: { type: 'exponential', rate: 1 / 2400 },
          mttr: { type: 'constant', value: 45 },
          preemptActive: true,
        },
      },
      {
        id: 'cnc-mill-3',
        name: 'CNC Mill 3',
        kind: 'processor',
        pose: pose(-1, 2.2),
        flowPosition: { x: 420, y: 240 },
        processTime: { type: 'triangular', min: 14, mode: 17, max: 22 },
        setupTime: { type: 'constant', value: 1.5 },
        requiredResource: { poolId: 'operator-pool', quantity: 1 },
        reliability: {
          mtbf: { type: 'exponential', rate: 1 / 2400 },
          mttr: { type: 'constant', value: 45 },
          preemptActive: true,
        },
      },
      {
        id: 'cnc-out-conv',
        name: 'Takeaway Conveyor',
        kind: 'conveyor',
        pose: pose(1.5, 0),
        flowPosition: { x: 640, y: 120 },
        length: 4,
        speed: 0.9,
        accumulating: true,
      },
      {
        id: 'cnc-sink',
        name: 'Finished Rack',
        kind: 'sink',
        pose: pose(6.5, 0),
        flowPosition: { x: 860, y: 120 },
      },
    ],
    edges: [
      { id: 'e-src-q', from: 'cnc-src', to: 'cnc-queue', kind: 'material' },
      { id: 'e-q-m1', from: 'cnc-queue', to: 'cnc-mill-1', kind: 'material' },
      { id: 'e-q-m2', from: 'cnc-queue', to: 'cnc-mill-2', kind: 'material' },
      { id: 'e-q-m3', from: 'cnc-queue', to: 'cnc-mill-3', kind: 'material' },
      { id: 'e-m1-conv', from: 'cnc-mill-1', to: 'cnc-out-conv', kind: 'material' },
      { id: 'e-m2-conv', from: 'cnc-mill-2', to: 'cnc-out-conv', kind: 'material' },
      { id: 'e-m3-conv', from: 'cnc-mill-3', to: 'cnc-out-conv', kind: 'material' },
      { id: 'e-conv-sink', from: 'cnc-out-conv', to: 'cnc-sink', kind: 'material' },
    ],
    resources: [
      { id: 'operator-pool', name: 'CNC Operators', capacity: 2 },
    ],
    plcTags: [],
    experiments: [],
  };
}

export function createPackagingLineModel(): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Packaging & Palletizing Line', units: 'meters', seed: 3 },
    nodes: [
      {
        id: 'pkg-src',
        name: 'Carton Feed',
        kind: 'source',
        pose: pose(-8, 0),
        flowPosition: { x: 0, y: 80 },
        interarrival: { type: 'constant', value: 3 },
        entityType: 'Carton',
      },
      {
        id: 'pkg-infeed',
        name: 'Infeed Conveyor',
        kind: 'conveyor',
        pose: pose(-6.8, 0),
        flowPosition: { x: 200, y: 80 },
        length: 3.5,
        speed: 1.0,
        accumulating: true,
      },
      {
        id: 'pkg-case-packer',
        name: '4-Pack Case Packer',
        kind: 'combiner',
        pose: pose(-2.0, 0),
        flowPosition: { x: 400, y: 80 },
        batchSize: 4,
        processTime: { type: 'normal', mean: 4.5, stdDev: 0.4, min: 2 },
      },
      {
        id: 'pkg-checkweigher',
        name: 'Checkweigher',
        kind: 'processor',
        pose: pose(0.4, 0),
        flowPosition: { x: 600, y: 80 },
        processTime: { type: 'constant', value: 2.5 },
      },
      {
        id: 'pkg-decide',
        name: 'QC Gate (90/10)',
        kind: 'logic',
        logicType: 'Decide',
        pose: pose(2.4, 0),
        flowPosition: { x: 800, y: 80 },
        branches: [
          { edgeId: 'e-qc-pass', weight: 90 },
          { edgeId: 'e-qc-rework', weight: 10 },
        ],
      },
      {
        id: 'pkg-outfeed',
        name: 'Shipping Conveyor',
        kind: 'conveyor',
        pose: pose(3.6, -1.2),
        flowPosition: { x: 1020, y: 0 },
        length: 3.5,
        speed: 1.1,
        accumulating: true,
      },
      {
        id: 'pkg-ship-sink',
        name: 'Ship Dock',
        kind: 'sink',
        pose: pose(8.0, -1.2),
        flowPosition: { x: 1240, y: 0 },
      },
      {
        id: 'pkg-rework-q',
        name: 'Rework Buffer',
        kind: 'queue',
        pose: pose(3.8, 2.0),
        flowPosition: { x: 1020, y: 180 },
        capacity: 15,
        discipline: 'FIFO',
      },
      {
        id: 'pkg-unpack',
        name: 'Rework Unpacker',
        kind: 'separator',
        pose: pose(6.0, 2.0),
        flowPosition: { x: 1240, y: 180 },
        splitCount: 4,
        processTime: { type: 'constant', value: 5 },
      },
      {
        id: 'pkg-rework-sink',
        name: 'Rework Bin',
        kind: 'sink',
        pose: pose(8.2, 2.0),
        flowPosition: { x: 1460, y: 180 },
      },
    ],
    edges: [
      { id: 'e-src-in', from: 'pkg-src', to: 'pkg-infeed', kind: 'material' },
      { id: 'e-in-pack', from: 'pkg-infeed', to: 'pkg-case-packer', kind: 'material' },
      { id: 'e-pack-weigh', from: 'pkg-case-packer', to: 'pkg-checkweigher', kind: 'material' },
      { id: 'e-weigh-qc', from: 'pkg-checkweigher', to: 'pkg-decide', kind: 'material' },
      { id: 'e-qc-pass', from: 'pkg-decide', to: 'pkg-outfeed', kind: 'logic', weight: 90 },
      { id: 'e-qc-rework', from: 'pkg-decide', to: 'pkg-rework-q', kind: 'logic', weight: 10 },
      { id: 'e-out-ship', from: 'pkg-outfeed', to: 'pkg-ship-sink', kind: 'material' },
      { id: 'e-rwq-sep', from: 'pkg-rework-q', to: 'pkg-unpack', kind: 'material' },
      { id: 'e-sep-rwsink', from: 'pkg-unpack', to: 'pkg-rework-sink', kind: 'material' },
    ],
    resources: [],
    plcTags: [],
    experiments: [],
  };
}

export function createBlankFloorModel(): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Custom Factory Floor', units: 'meters', seed: 1 },
    nodes: [
      {
        id: 'src-1',
        name: 'Source 1',
        kind: 'source',
        pose: pose(-3, 0),
        flowPosition: { x: 0, y: 0 },
        interarrival: { type: 'exponential', rate: 1 / 5 },
      },
      {
        id: 'sink-1',
        name: 'Sink 1',
        kind: 'sink',
        pose: pose(3, 0),
        flowPosition: { x: 360, y: 0 },
      },
    ],
    edges: [
      { id: 'e-1', from: 'src-1', to: 'sink-1', kind: 'material' },
    ],
    resources: [],
    plcTags: [],
    experiments: [],
  };
}

export function createAgvWarehouseModel(): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Warehouse & AGV Fulfillment Center', units: 'meters', seed: 19 },
    nodes: [
      {
        id: 'receiving-dock',
        name: 'Receiving Dock',
        kind: 'source',
        pose: pose(-9, 0),
        flowPosition: { x: 0, y: 120 },
        interarrival: { type: 'exponential', rate: 1 / 22 },
        skuMix: [
          { entityType: 'SKU-A', weight: 5 },
          { entityType: 'SKU-B', weight: 3 },
          { entityType: 'SKU-C', weight: 2 },
        ],
      },
      {
        id: 'inbound-staging',
        name: 'Inbound Staging',
        kind: 'queue',
        pose: pose(-6, 0),
        flowPosition: { x: 200, y: 120 },
        capacity: 24,
        discipline: 'FIFO',
      },
      {
        id: 'highbay-rack-1',
        name: 'High-Bay Storage Rack',
        kind: 'rack',
        pose: pose(-1.5, 0),
        flowPosition: { x: 420, y: 120 },
        bays: 4,
        levels: 3,
        slotsPerBay: 3,
        dwellTime: { type: 'uniform', min: 45, max: 90 },
      },
      {
        id: 'outbound-staging',
        name: 'Outbound Staging',
        kind: 'queue',
        pose: pose(3.5, 0),
        flowPosition: { x: 640, y: 120 },
        capacity: 20,
        discipline: 'FIFO',
      },
      {
        id: 'pack-station',
        name: 'Pack & Label Station',
        kind: 'processor',
        pose: pose(6.5, 0),
        flowPosition: { x: 860, y: 120 },
        processTime: { type: 'triangular', min: 12, mode: 18, max: 28 },
        setupTime: { type: 'constant', value: 15 },
        changeoverOnly: true,
      },
      {
        id: 'express-lane',
        name: 'Express Lane (SKU-A)',
        kind: 'sink',
        pose: pose(9.5, -1.6),
        flowPosition: { x: 1080, y: 30 },
      },
      {
        id: 'bulk-shipping',
        name: 'Bulk Shipping (SKU-B/C)',
        kind: 'sink',
        pose: pose(9.5, 1.6),
        flowPosition: { x: 1080, y: 210 },
      },
    ],
    edges: [
      { id: 'e-dock-in', from: 'receiving-dock', to: 'inbound-staging', kind: 'material' },
      {
        id: 'e-in-rack',
        from: 'inbound-staging',
        to: 'highbay-rack-1',
        kind: 'material',
        transportPoolId: 'agv-fleet',
      },
      {
        id: 'e-rack-out',
        from: 'highbay-rack-1',
        to: 'outbound-staging',
        kind: 'material',
        transportPoolId: 'forklift-fleet',
      },
      { id: 'e-out-pack', from: 'outbound-staging', to: 'pack-station', kind: 'material' },
      { id: 'e-pack-exp', from: 'pack-station', to: 'express-lane', kind: 'material', entityTypes: ['SKU-A'] },
      { id: 'e-pack-bulk', from: 'pack-station', to: 'bulk-shipping', kind: 'material', entityTypes: ['SKU-B', 'SKU-C'] },
    ],
    resources: [
      {
        id: 'agv-fleet',
        name: 'AGV Fleet',
        capacity: 3,
        mobile: true,
        vehicleKind: 'agv',
        speed: 2.2,
        loadTime: 2,
        unloadTime: 2,
        pose: pose(-3.5, 2.4),
      },
      {
        id: 'forklift-fleet',
        name: 'Forklift Fleet',
        capacity: 2,
        mobile: true,
        vehicleKind: 'forklift',
        speed: 2.8,
        loadTime: 3,
        unloadTime: 3,
        pose: pose(1.2, 2.4),
      },
    ],
    plcTags: [],
    experiments: [
      {
        id: 'exp-warehouse-shift',
        name: '8h Warehouse Shift',
        replications: 5,
        warmupDuration: 1800,
        runDuration: 28800,
        baseSeed: 19,
      },
    ],
  };
}

export const MODEL_TEMPLATES: readonly ModelTemplate[] = [
  {
    id: 'workcell',
    name: '6-Station Robotic Workcell',
    description: 'Conveyors, 6-station rotary indexing table, shared robot arm & MTBF/MTTR inspection',
    create: createManufacturingWorkcellModel,
  },
  {
    id: 'agv-warehouse',
    name: 'Warehouse & AGV Fulfillment Center',
    description: 'Multi-SKU receiving, AGV putaway to high-bay rack, forklift retrieval & SKU changeover packing',
    create: createAgvWarehouseModel,
  },
  {
    id: 'parallel-cnc',
    name: 'Parallel CNC Job Shop',
    description: 'Shortest-queue router feeding 3 CNC mills sharing a 2-operator pool',
    create: createParallelCncShopModel,
  },
  {
    id: 'packaging-line',
    name: 'Packaging & Palletizing Line',
    description: '4-pack combiner, checkweigher, 90/10 QC Decide split, and rework unpacker',
    create: createPackagingLineModel,
  },
  {
    id: 'blank-floor',
    name: 'Blank Factory Floor',
    description: 'Minimal Source -> Sink starter canvas',
    create: createBlankFloorModel,
  },
];
