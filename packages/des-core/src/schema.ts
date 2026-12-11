import type { DistributionSpec } from './distributions.js';

export type StationState =
  | 'processing'
  | 'idle'
  | 'blocked'
  | 'starved'
  | 'down'
  | 'setup';

export interface Pose3D {
  position: [number, number, number];
  rotation: [number, number, number];
  scale?: [number, number, number];
}

export interface ReliabilitySpec {
  mtbf: DistributionSpec;
  mttr: DistributionSpec;
  preemptActive?: boolean;
}

export interface ShiftWindow {
  startSec: number;
  endSec: number;
}

export type RoutingPolicy = 'firstAvailable' | 'roundRobin' | 'shortestQueue';

export type LabelValue = string | number | boolean;

export interface GlobalTable {
  id: string;
  name: string;
  columns: string[];
  rows: Array<Array<LabelValue>>;
}

export interface NodeTriggers {
  onCreation?: string;
  onEntry?: string;
  onExit?: string;
  onProcessFinish?: string;
}

export interface ScriptLogEntry {
  time: number;
  nodeId: string;
  message: string;
}

export interface SimNodeBase {
  id: string;
  name: string;
  pose: Pose3D;
  flowPosition?: { x: number; y: number };
  routing?: RoutingPolicy;
  costPerHour?: number;
  powerKw?: number;
  triggers?: NodeTriggers;
  assetRef?: { kind: 'procedural' | 'glb' | 'step'; uri?: string; params?: Record<string, number> };
}

export interface FloorBarrier {
  id: string;
  name?: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface NavigationConfig {
  enableAStar?: boolean;
  gridResolution?: number;
  barriers?: FloorBarrier[];
}

export interface EconomicsConfig {
  currency?: string;
  unitRevenue?: number;
  holdingCostPerUnitHr?: number;
  energyCostPerKwh?: number;
  skuRevenue?: Record<string, number>;
}

export type VehicleKind = 'agv' | 'forklift' | 'operator' | 'robot';

export interface SkuMixEntry {
  entityType: string;
  weight: number;
}

export type SimNode =
  | (SimNodeBase & { kind: 'source'; interarrival: DistributionSpec; maxEntities?: number; entityType?: string; skuMix?: SkuMixEntry[] })
  | (SimNodeBase & { kind: 'queue'; capacity: number; discipline: 'FIFO' | 'LIFO' | 'skuPriority'; prioritySkus?: string[] })
  | (SimNodeBase & {
      kind: 'processor';
      processTime: DistributionSpec;
      processTimeExpr?: string;
      setupTime?: DistributionSpec;
      changeoverOnly?: boolean;
      servers?: number;
      requiredResource?: { poolId: string; quantity: number };
      reliability?: ReliabilitySpec;
      shifts?: ShiftWindow[];
    })
  | (SimNodeBase & { kind: 'conveyor'; length: number; speed: number; accumulating: boolean; slotSpacing?: number })
  | (SimNodeBase & { kind: 'rotaryTable'; stations: number; indexTime: number; dwellTime: DistributionSpec })
  | (SimNodeBase & { kind: 'combiner'; batchSize: number; processTime: DistributionSpec })
  | (SimNodeBase & { kind: 'separator'; splitCount: number; processTime: DistributionSpec })
  | (SimNodeBase & { kind: 'rack'; bays: number; levels: number; slotsPerBay: number; dwellTime?: DistributionSpec })
  | (SimNodeBase & { kind: 'sink' })
  | (SimNodeBase & {
      kind: 'logic';
      logicType:
        | 'Batch'
        | 'Split'
        | 'AcquireResource'
        | 'ReleaseResource'
        | 'Decide'
        | 'AssignLabels'
        | 'Delay'
        | 'CustomCode'
        | 'PushToList'
        | 'PullFromList';
      poolId?: string;
      quantity?: number;
      decideMode?: 'weighted' | 'condition' | 'byLabel';
      conditionExpr?: string;
      labelName?: string;
      labelAssignments?: Array<{ key: string; expr: string }>;
      delay?: DistributionSpec;
      delayExpr?: string;
      code?: string;
      listName?: string;
      pullQuery?: string;
      branches?: Array<{ edgeId: string; weight: number; matchValue?: LabelValue }>;
    });

export interface SimEdge {
  id: string;
  from: string;
  to: string;
  kind: 'material' | 'logic';
  weight?: number;
  entityTypes?: string[];
  transportPoolId?: string;
  waypoints?: Array<[number, number]>;
}

export interface ResourcePool {
  id: string;
  name: string;
  capacity: number;
  pose?: Pose3D;
  mobile?: boolean;
  vehicleKind?: VehicleKind;
  speed?: number;
  loadTime?: number;
  unloadTime?: number;
  costPerHour?: number;
  powerKw?: number;
}

export interface TransporterPose {
  vehicleId: number;
  poolId: string;
  vehicleKind: VehicleKind;
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  busy: boolean;
  carryingEntityId?: number;
}

export interface EventTraceEntry {
  time: number;
  type: string;
  nodeId: string;
  detail: string;
}

export interface PlcTagBinding {
  id: string;
  direction: 'input' | 'output';
  dataType: 'bool' | 'int16' | 'int32' | 'float32';
  simTarget: { nodeId: string; property: string };
  address: string;
  protocolMeta?: {
    protocol?: 'soft' | 'opcua' | 'modbus-tcp' | 'modbus-rtu' | 'ethernet-ip';
    unitId?: number;
    registerType?: 'coil' | 'discrete' | 'holding' | 'input';
    cipSlot?: number;
    cipProgram?: string;
    cipElementPath?: string;
  };
}

export interface ExperimentConfig {
  id: string;
  name: string;
  replications: number;
  warmupDuration: number;
  runDuration: number;
  baseSeed: number;
}

export interface SimModelDocument {
  schemaVersion: '1.0.0';
  metadata: { name: string; units: 'meters' | 'millimeters'; seed: number };
  nodes: SimNode[];
  edges: SimEdge[];
  resources: ResourcePool[];
  plcTags: PlcTagBinding[];
  experiments: ExperimentConfig[];
  navigation?: NavigationConfig;
  economics?: EconomicsConfig;
  tables?: GlobalTable[];
  parameters?: Record<string, LabelValue>;
}

export const POSE_STRIDE = 8; // [entityId, x, y, z, rx, ry, rz, stateCode]

export interface StationKpi {
  nodeId: string;
  state: StationState;
  stateDurations: Record<StationState, number>;
  utilization: number;
  availability: number;
  throughputCount: number;
  wipCount: number;
}

export interface ResourcePoolKpi {
  poolId: string;
  capacity: number;
  busy: number;
  utilization: number;
  distanceMeters?: number;
  deliveries?: number;
}

export interface SkuKpi {
  entityType: string;
  count: number;
  meanLeadTime: number;
  revenue: number;
}

export interface FinancialKpi {
  currency: string;
  totalRevenue: number;
  equipmentCost: number;
  fleetLaborCost: number;
  holdingCost: number;
  energyKwh: number;
  energyCost: number;
  totalCost: number;
  netProfit: number;
  costPerUnit: number;
}

export interface KpiSnapshot {
  simTime: number;
  totalThroughput: number;
  totalWip: number;
  oee: number;
  meanLeadTime: number;
  leadTimeSamples: number[];
  stations: Record<string, StationKpi>;
  resources?: Record<string, ResourcePoolKpi>;
  skuStats?: Record<string, SkuKpi>;
  financials?: FinancialKpi;
  parameters?: Record<string, LabelValue>;
  lists?: Record<string, number>;
  scriptLogs?: ScriptLogEntry[];
}
