import { sampleDistribution, type DistributionSpec } from './distributions.js';
import { EventQueue, SimClock } from './heap.js';
import { ReliabilityController } from './reliability.js';
import { SeededRng } from './rng.js';
import type {
  EventTraceEntry,
  KpiSnapshot,
  ResourcePoolKpi,
  SimModelDocument,
  SimNode,
  StationState,
  TransporterPose,
  VehicleKind,
} from './schema.js';
import { StationStatsTracker } from './stats.js';
import { validateModel } from './validator.js';

export interface TagBusHook {
  readTag(nodeId: string, property: string): number | boolean | undefined;
  writeTag(nodeId: string, property: string, value: number | boolean): void;
}

export interface EntityRuntime {
  readonly entityId: number;
  readonly entityType: string;
  readonly createdAt: number;
  readonly nodeId: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly stateCode: number;
}

interface OutletRuntime {
  id: string;
  target: StationRuntime;
  weight: number;
  entityTypes?: string[];
  transportPoolId?: string;
}

interface VehicleRuntime {
  vehicleId: number;
  poolId: string;
  vehicleKind: VehicleKind;
  speed: number;
  loadTime: number;
  unloadTime: number;
  state: 'idle' | 'toPickup' | 'loading' | 'toDropoff' | 'unloading';
  fromPos: [number, number, number];
  toPos: [number, number, number];
  startTime: number;
  arriveTime: number;
  yaw: number;
  carrying?: EntityRuntime;
}

interface TransporterFleet {
  pool: ResourcePool;
  vehicles: VehicleRuntime[];
  freeIds: number[];
}

interface StationRuntime {
  spec: SimNode;
  rng?: SeededRng;
  state: StationState;
  next?: StationRuntime;
  waitingUpstream: Set<StationRuntime>;
  buffer: EntityRuntime[];
  blockedOutbound?: EntityRuntime;
  active?: EntityRuntime;
  lastEntityType?: string;
  reservedIncoming: number;
  generated: number;
  outlets: OutletRuntime[];
  routeCursor: number;
  reliability?: ReliabilityController;
  work?: { state: StationState; remaining: number; due?: number; generation: number; finish: () => void };
  belt?: { items: Array<{ entity: EntityRuntime; distance: number }>; updated: number; running: boolean; generation: number; entryEye: boolean; exitEye: boolean };
  pockets?: Map<number, EntityRuntime>;
  rackSlots?: Map<number, { entity: EntityRuntime; readyAt: number }>;
  indexing?: boolean;
  indexReady?: boolean;
}

interface ResourceRequest {
  owner: number;
  quantity: number;
  priority: number;
  start: () => void;
}

class ResourcePool {
  private readonly waiting: ResourceRequest[] = [];
  private readonly held = new Map<number, number>();
  private available: number;
  private busyTime = 0;
  private lastUpdated = 0;

  constructor(
    private readonly id: string,
    private readonly capacity: number,
    private readonly nowFn: () => number,
  ) {
    this.available = capacity;
  }

  private recordTime(now: number): void {
    const dt = now - this.lastUpdated;
    if (dt > 0) {
      this.busyTime += (this.capacity - this.available) * dt;
      this.lastUpdated = now;
    }
  }

  snapshot(now: number): ResourcePoolKpi {
    this.recordTime(now);
    const busy = this.capacity - this.available;
    return {
      poolId: this.id,
      capacity: this.capacity,
      busy,
      utilization: now > 0 && this.capacity > 0 ? this.busyTime / (this.capacity * now) : 0,
    };
  }

  assertCanRelease(owner: number, quantity: number): void {
    if ((this.held.get(owner) ?? 0) < quantity) {
      throw new Error(`Entity ${owner} cannot release ${quantity} from pool "${this.id}": insufficient holdings`);
    }
  }

  mergeOwnership(from: number, into: number): void {
    const quantity = this.held.get(from);
    if (quantity === undefined) return;
    this.held.delete(from);
    this.held.set(into, (this.held.get(into) ?? 0) + quantity);
  }

  acquire(request: ResourceRequest): void {
    const index = this.waiting.findIndex((waiting) => waiting.priority > request.priority);
    if (index < 0) this.waiting.push(request);
    else this.waiting.splice(index, 0, request);
    this.grantAvailable();
  }

  release(owner: number, quantity: number): void {
    this.assertCanRelease(owner, quantity);
    this.recordTime(this.nowFn());
    const remaining = this.held.get(owner)! - quantity;
    if (remaining === 0) this.held.delete(owner);
    else this.held.set(owner, remaining);
    this.available += quantity;
    this.grantAvailable();
  }

  private grantAvailable(): void {
    if (this.waiting.length > 0 && this.waiting[0].quantity <= this.available) {
      this.recordTime(this.nowFn());
    }
    while (this.waiting.length > 0 && this.waiting[0].quantity <= this.available) {
      const request = this.waiting.shift()!;
      this.available -= request.quantity;
      this.held.set(request.owner, (this.held.get(request.owner) ?? 0) + request.quantity);
      request.start();
    }
  }
}

const MAX_OPERATIONS_PER_TIMESTAMP = 100_000;
const MAX_TRACE_ENTRIES = 150;

const stateCodes: Record<StationState, number> = {
  idle: 0, processing: 1, blocked: 2, starved: 3, down: 4, setup: 5,
};

export class SimEngine {
  private readonly events = new EventQueue();
  private readonly clock = new SimClock();
  private readonly stations = new Map<string, StationRuntime>();
  private readonly conveyors: StationRuntime[] = [];
  private readonly pools = new Map<string, ResourcePool>();
  private readonly fleets = new Map<string, TransporterFleet>();
  private readonly activeEntities = new Map<number, EntityRuntime>();
  private readonly transfers = new Set<StationRuntime>();
  private readonly trace: EventTraceEntry[] = [];
  private readonly doc: SimModelDocument;
  private readonly defaultSeed: number;
  readonly tagBus?: TagBusHook;
  private stats!: StationStatsTracker;
  private nextEntityId = 1;
  private operationTime = 0;
  private operationsAtTime = 0;
  private operationLimitError?: Error;

  constructor(doc: SimModelDocument, options?: { seedOverride?: number; tagBus?: TagBusHook }) {
    const validated = validateModel(doc);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    this.doc = structuredClone(validated.value);
    this.defaultSeed = options?.seedOverride ?? doc.metadata.seed;
    this.tagBus = options?.tagBus;
    this.reset();
  }

  reset(seed = this.defaultSeed): void {
    if (!Number.isSafeInteger(seed)) throw new RangeError('Simulation seed must be a safe integer');
    this.clock.reset();
    this.events.clear();
    this.stations.clear();
    this.pools.clear();
    this.fleets.clear();
    this.conveyors.length = 0;
    this.activeEntities.clear();
    this.transfers.clear();
    this.trace.length = 0;
    this.nextEntityId = 1;
    this.operationTime = 0;
    this.operationsAtTime = 0;
    this.operationLimitError = undefined;
    this.stats = new StationStatsTracker(this.doc.nodes.map((node) => node.id));

    const rng = new SeededRng(seed);
    let nextStream = 0;
    for (const spec of this.doc.nodes) {
      // Deterministic queues and sinks do not consume stream IDs.
      const stationRng = !['queue', 'sink', 'conveyor'].includes(spec.kind)
        ? rng.fork(nextStream++)
        : undefined;
      this.stations.set(spec.id, {
        spec, rng: stationRng, state: 'idle',
        waitingUpstream: new Set(), buffer: [], reservedIncoming: 0, generated: 0, outlets: [], routeCursor: 0,
      });
    }
    for (const edge of this.doc.edges) {
      const from = this.stations.get(edge.from)!;
      if (edge.kind !== 'material' && from.spec.kind !== 'logic') continue;
      from.outlets.push({
        id: edge.id,
        target: this.stations.get(edge.to)!,
        weight: edge.weight ?? 1,
        entityTypes: edge.entityTypes,
        transportPoolId: edge.transportPoolId,
      });
      // Ordinary stations have one outlet. Branch selection belongs to Decide.
      from.next ??= this.stations.get(edge.to)!;
    }
    for (const resource of this.doc.resources) {
      const pool = new ResourcePool(resource.id, resource.capacity, () => this.simTime);
      this.pools.set(resource.id, pool);
      if (resource.mobile) {
        const base = resource.pose?.position ?? [0, 0, -2.5];
        const kind = resource.vehicleKind ?? 'agv';
        const speed = resource.speed ?? 1.6;
        const loadTime = resource.loadTime ?? 1;
        const unloadTime = resource.unloadTime ?? 1;
        const vehicles: VehicleRuntime[] = [];
        const freeIds: number[] = [];
        for (let i = 0; i < resource.capacity; i++) {
          const vehicleId = i + 1;
          const pos: [number, number, number] = [base[0] + (i - (resource.capacity - 1) / 2) * 0.9, base[1], base[2]];
          vehicles.push({
            vehicleId,
            poolId: resource.id,
            vehicleKind: kind,
            speed,
            loadTime,
            unloadTime,
            state: 'idle',
            fromPos: [...pos],
            toPos: [...pos],
            startTime: 0,
            arriveTime: 0,
            yaw: resource.pose?.rotation[1] ?? 0,
          });
          freeIds.push(vehicleId);
        }
        this.fleets.set(resource.id, { pool, vehicles, freeIds });
      }
    }
    for (const station of this.stations.values()) {
      if (station.spec.kind === 'source' && station.spec.maxEntities !== 0) {
        this.schedule(station, 'arrival', 0, () => this.arrive(station));
      } else if (station.spec.kind === 'processor') {
        const { reliability, shifts } = station.spec;
        station.reliability = new ReliabilityController(reliability, shifts,
          distribution => this.sampleDuration(station, distribution),
          (type, delay, action) => this.schedule(station, type, delay, action, -1),
          () => this.updateProcessor(station));
        this.updateProcessor(station);
      } else if (station.spec.kind === 'conveyor') {
        station.belt = { items: [], updated: 0, running: true, generation: 0, entryEye: false, exitEye: false };
        this.conveyors.push(station);
        this.tagBus?.writeTag(station.spec.id, 'photoeyeEntry', false);
        this.tagBus?.writeTag(station.spec.id, 'photoeyeExit', false);
      } else if (station.spec.kind === 'rotaryTable') {
        station.pockets = new Map();
        this.setIndexReady(station, true);
      } else if (station.spec.kind === 'rack') {
        station.rackSlots = new Map();
      }
    }
  }

  get simTime(): number {
    return this.clock.now;
  }

  step(): boolean {
    if (this.operationLimitError) throw this.operationLimitError;
    this.readCommands();
    const event = this.events.peek();
    if (!event) return false;
    this.countOperation(event.timestamp, event.type, event.nodeId);
    this.events.pop();
    this.clock.advanceTo(event.timestamp);
    (event.payload as () => void)();
    this.readCommands();
    // Process same-time transfers iteratively, including any released upstream capacity.
    for (const station of this.transfers) {
      this.countOperation(this.simTime, 'material transfer', station.spec.id);
      this.transfers.delete(station);
      this.transfer(station);
      this.readCommands();
    }
    return true;
  }

  runUntil(targetTime: number): void {
    if (this.operationLimitError) throw this.operationLimitError;
    if (!Number.isFinite(targetTime) || targetTime < this.simTime) {
      throw new RangeError('Simulation target must be finite and at least the current time');
    }
    this.readCommands();
    let next = this.events.peek();
    while (next && next.timestamp <= targetTime) {
      this.step();
      next = this.events.peek();
    }
    this.clock.advanceTo(targetTime);
  }

  getResourceKpis(): Record<string, ResourcePoolKpi> {
    const out: Record<string, ResourcePoolKpi> = {};
    for (const [id, pool] of this.pools) {
      out[id] = pool.snapshot(this.simTime);
    }
    return out;
  }

  getKpiSnapshot(): KpiSnapshot {
    const snapshot = this.stats.snapshot(this.simTime);
    return this.pools.size > 0
      ? { ...snapshot, resources: this.getResourceKpis() }
      : snapshot;
  }

  getLeadTimeTotals(): { count: number; sum: number } {
    return this.stats.getLeadTimeTotals();
  }

  private recordTrace(type: string, nodeId: string, detail: string): void {
    if (this.trace.length >= MAX_TRACE_ENTRIES) {
      this.trace.shift();
    }
    this.trace.push({ time: this.simTime, type, nodeId, detail });
  }

  getEventTrace(): ReadonlyArray<EventTraceEntry> {
    return this.trace;
  }

  private interpolateVehiclePos(vehicle: VehicleRuntime): [number, number, number] {
    if (vehicle.state === 'idle' || vehicle.state === 'loading' || vehicle.state === 'unloading' || vehicle.arriveTime <= vehicle.startTime) {
      return [...vehicle.toPos];
    }
    const alpha = Math.min(1, Math.max(0, (this.simTime - vehicle.startTime) / (vehicle.arriveTime - vehicle.startTime)));
    return [
      vehicle.fromPos[0] + (vehicle.toPos[0] - vehicle.fromPos[0]) * alpha,
      vehicle.fromPos[1] + (vehicle.toPos[1] - vehicle.fromPos[1]) * alpha,
      vehicle.fromPos[2] + (vehicle.toPos[2] - vehicle.fromPos[2]) * alpha,
    ];
  }

  getTransporters(): ReadonlyArray<TransporterPose> {
    const out: TransporterPose[] = [];
    for (const fleet of this.fleets.values()) {
      for (const vehicle of fleet.vehicles) {
        out.push({
          vehicleId: vehicle.vehicleId,
          poolId: vehicle.poolId,
          vehicleKind: vehicle.vehicleKind,
          position: this.interpolateVehiclePos(vehicle),
          rotation: [0, vehicle.yaw, 0],
          busy: vehicle.state !== 'idle',
          carryingEntityId: vehicle.carrying?.entityId,
        });
      }
    }
    return out;
  }

  getActiveEntities(): ReadonlyArray<EntityRuntime> {
    for (const station of this.conveyors) this.advanceBelt(station);
    for (const fleet of this.fleets.values()) {
      for (const vehicle of fleet.vehicles) {
        if (vehicle.carrying) {
          const [vx, vy, vz] = this.interpolateVehiclePos(vehicle);
          const current = this.activeEntities.get(vehicle.carrying.entityId);
          if (current) {
            this.activeEntities.set(current.entityId, {
              ...current,
              position: [vx, vy + 0.34, vz],
              rotation: [0, vehicle.yaw, 0],
            });
          }
        }
      }
    }
    return [...this.activeEntities.values()].map((entity) => ({
      ...entity, position: [...entity.position], rotation: [...entity.rotation],
      stateCode: stateCodes[this.stations.get(entity.nodeId)!.state],
    }));
  }

  private countOperation(time: number, action: string, nodeId: string): void {
    if (time !== this.operationTime) {
      this.operationTime = time;
      this.operationsAtTime = 0;
    }
    if (++this.operationsAtTime > MAX_OPERATIONS_PER_TIMESTAMP) {
      this.operationLimitError = new Error(
        `Simulation exceeded the same-timestamp operation limit of ${MAX_OPERATIONS_PER_TIMESTAMP} `
        + `at time ${time} during ${action} at station "${nodeId}". Check for a zero-duration cycle `
        + 'or a source that generates indefinitely without advancing the simulation clock.',
      );
      throw this.operationLimitError;
    }
  }

  private setState(station: StationRuntime, state: StationState): void {
    station.state = state;
    this.stats.setState(station.spec.id, state, this.simTime);
  }

  private schedule(station: StationRuntime, type: string, delay: number, action: () => void, priority = 0): void {
    const timestamp = this.simTime + delay;
    if (!Number.isFinite(timestamp) || delay < 0) {
      throw new RangeError(`Invalid ${type} duration for station "${station.spec.id}"`);
    }
    this.events.push({ timestamp, priority, type, nodeId: station.spec.id, payload: action });
  }

  private sampleDuration(station: StationRuntime, spec: DistributionSpec): number {
    const duration = sampleDistribution(spec, station.rng!);
    if (!Number.isFinite(duration) || duration < 0) {
      throw new RangeError(`Expected a finite, nonnegative duration for station "${station.spec.id}"`);
    }
    return duration;
  }

  private sampleSkuType(station: StationRuntime): string {
    const { spec } = station;
    if (spec.kind !== 'source') return 'default';
    if (!spec.skuMix?.length) return spec.entityType ?? 'default';
    const total = spec.skuMix.reduce((sum, entry) => sum + entry.weight, 0);
    if (!(total > 0)) return spec.entityType ?? 'default';
    let draw = station.rng!.nextFloat() * total;
    for (const entry of spec.skuMix) {
      draw -= entry.weight;
      if (draw <= 0) return entry.entityType;
    }
    return spec.skuMix[spec.skuMix.length - 1]!.entityType;
  }

  private arrive(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'source') return;
    const entityType = this.sampleSkuType(station);
    const entity = this.atStation({
      entityId: this.nextEntityId++, entityType, createdAt: this.simTime,
    }, station);
    station.generated++;
    this.stats.updateWip(spec.id, 1);
    station.active = entity;
    station.blockedOutbound = entity;
    this.recordTrace('arrival', spec.id, `Entity #${entity.entityId} (${entityType})`);
    this.transfers.add(station);
  }

  private atStation(
    entity: Pick<EntityRuntime, 'entityId' | 'entityType' | 'createdAt'>,
    station: StationRuntime,
  ): EntityRuntime {
    const moved = {
      ...entity, nodeId: station.spec.id, stateCode: stateCodes[station.state],
      position: station.spec.pose.position, rotation: station.spec.pose.rotation,
    };
    this.activeEntities.set(moved.entityId, moved);
    return moved;
  }

  private canAccept(station: StationRuntime): boolean {
    switch (station.spec.kind) {
      case 'sink': return true;
      case 'queue': return station.buffer.length + station.reservedIncoming < station.spec.capacity;
      case 'processor': return !station.active && station.reservedIncoming === 0 && !!station.reliability?.available;
      case 'conveyor': {
        this.advanceBelt(station);
        const belt = station.belt!;
        const tail = belt.items.at(-1);
        const maxItems = Math.ceil(station.spec.length / this.spacing(station));
        return belt.running && (!tail || tail.distance >= this.spacing(station)) && belt.items.length + station.reservedIncoming < maxItems;
      }
      case 'rotaryTable': return !station.pockets!.has(0) && !station.blockedOutbound && station.reservedIncoming === 0;
      case 'rack': {
        const cap = station.spec.bays * station.spec.levels * station.spec.slotsPerBay;
        return station.rackSlots!.size + station.reservedIncoming < cap;
      }
      case 'combiner': case 'separator': case 'logic': return !station.active && station.reservedIncoming === 0;
      default: return false;
    }
  }

  private wipOf(station: StationRuntime): number {
    return (
      station.buffer.length
      + (station.active ? 1 : 0)
      + (station.belt?.items.length ?? 0)
      + (station.pockets?.size ?? 0)
      + (station.rackSlots?.size ?? 0)
      + station.reservedIncoming
    );
  }

  private outletAccepts(outlet: OutletRuntime, entity: EntityRuntime): boolean {
    if (outlet.entityTypes?.length && !outlet.entityTypes.includes(entity.entityType)) {
      return false;
    }
    return this.canAccept(outlet.target);
  }

  private selectOutlet(station: StationRuntime, entity: EntityRuntime): OutletRuntime | undefined {
    const { spec, outlets, next } = station;
    if (spec.kind === 'logic' && spec.logicType === 'Decide') {
      const outlet = outlets.find((o) => o.target === next);
      return outlet && this.outletAccepts(outlet, entity) ? outlet : undefined;
    }
    if (outlets.length === 0) return undefined;
    if (outlets.length === 1) {
      return this.outletAccepts(outlets[0]!, entity) ? outlets[0]! : undefined;
    }
    const policy = spec.routing ?? 'firstAvailable';
    const len = outlets.length;
    if (policy === 'roundRobin') {
      for (let i = 0; i < len; i++) {
        const idx = (station.routeCursor + i) % len;
        if (this.outletAccepts(outlets[idx]!, entity)) {
          station.routeCursor = (idx + 1) % len;
          return outlets[idx]!;
        }
      }
      return undefined;
    }
    if (policy === 'shortestQueue') {
      let best: OutletRuntime | undefined;
      let bestWip = Infinity;
      for (const outlet of outlets) {
        if (!this.outletAccepts(outlet, entity)) continue;
        const wip = this.wipOf(outlet.target);
        if (wip < bestWip) {
          bestWip = wip;
          best = outlet;
        }
      }
      return best;
    }
    for (const outlet of outlets) {
      if (this.outletAccepts(outlet, entity)) return outlet;
    }
    return undefined;
  }

  private stationAnchor(station: StationRuntime): [number, number, number] {
    const [x, y, z] = station.spec.pose.position;
    if (station.spec.kind === 'conveyor') {
      const [, ry, rz] = station.spec.pose.rotation;
      return [
        x + station.spec.length * Math.cos(ry) * Math.cos(rz),
        y,
        z - station.spec.length * Math.sin(ry) * Math.cos(rz),
      ];
    }
    return [x, y, z];
  }

  private dispatchTransport(
    poolId: string,
    entity: EntityRuntime,
    from: StationRuntime,
    to: StationRuntime,
  ): void {
    const fleet = this.fleets.get(poolId);
    if (!fleet) {
      to.reservedIncoming = Math.max(0, to.reservedIncoming - 1);
      this.accept(to, entity);
      return;
    }

    this.recordTrace('transport-dispatch', from.spec.id, `Dispatch ${poolId} -> ${to.spec.id} (#${entity.entityId})`);
    fleet.pool.acquire({
      owner: entity.entityId,
      quantity: 1,
      priority: 0,
      start: () => {
        const vehicleId = fleet.freeIds.shift();
        const vehicle = fleet.vehicles.find((v) => v.vehicleId === vehicleId) ?? fleet.vehicles[0]!;
        const pickupPos = this.stationAnchor(from);
        const dropoffPos: [number, number, number] = [...to.spec.pose.position];
        const vPos = this.interpolateVehiclePos(vehicle);
        const distToPickup = Math.hypot(pickupPos[0] - vPos[0], pickupPos[2] - vPos[2]);
        const travelPickup = vehicle.speed > 0 ? distToPickup / vehicle.speed : 0;

        vehicle.state = 'toPickup';
        vehicle.fromPos = vPos;
        vehicle.toPos = pickupPos;
        vehicle.startTime = this.simTime;
        vehicle.arriveTime = this.simTime + travelPickup;
        if (distToPickup > 1e-4) {
          vehicle.yaw = Math.atan2(pickupPos[0] - vPos[0], pickupPos[2] - vPos[2]);
        }

        this.schedule(from, 'transport-pickup', travelPickup, () => {
          vehicle.state = 'loading';
          vehicle.fromPos = [...pickupPos];
          vehicle.toPos = [...pickupPos];
          vehicle.startTime = this.simTime;
          vehicle.arriveTime = this.simTime + vehicle.loadTime;

          this.schedule(from, 'transport-loaded', vehicle.loadTime, () => {
            const distToDrop = Math.hypot(dropoffPos[0] - pickupPos[0], dropoffPos[2] - pickupPos[2]);
            const travelDrop = vehicle.speed > 0 ? distToDrop / vehicle.speed : 0;
            vehicle.state = 'toDropoff';
            vehicle.carrying = entity;
            vehicle.fromPos = [...pickupPos];
            vehicle.toPos = dropoffPos;
            vehicle.startTime = this.simTime;
            vehicle.arriveTime = this.simTime + travelDrop;
            if (distToDrop > 1e-4) {
              vehicle.yaw = Math.atan2(dropoffPos[0] - pickupPos[0], dropoffPos[2] - pickupPos[2]);
            }

            this.schedule(to, 'transport-dropoff', travelDrop, () => {
              vehicle.state = 'unloading';
              vehicle.fromPos = [...dropoffPos];
              vehicle.toPos = [...dropoffPos];
              vehicle.startTime = this.simTime;
              vehicle.arriveTime = this.simTime + vehicle.unloadTime;

              this.schedule(to, 'transport-complete', vehicle.unloadTime, () => {
                vehicle.carrying = undefined;
                vehicle.state = 'idle';
                to.reservedIncoming = Math.max(0, to.reservedIncoming - 1);
                this.recordTrace('transport-complete', to.spec.id, `${poolId} delivered #${entity.entityId}`);
                this.accept(to, entity);
                fleet.freeIds.push(vehicle.vehicleId);
                fleet.pool.release(entity.entityId, 1);
                for (const waiting of to.waitingUpstream) this.transfers.add(waiting);
              });
            });
          });
        });
      },
    });
  }

  private earliestReadyRackSlot(station: StationRuntime): { slot: number; entity: EntityRuntime } | undefined {
    if (!station.rackSlots?.size) return undefined;
    let best: { slot: number; entity: EntityRuntime; readyAt: number } | undefined;
    for (const [slot, entry] of station.rackSlots) {
      if (entry.readyAt > this.simTime) continue;
      if (!best || entry.readyAt < best.readyAt) {
        best = { slot, entity: entry.entity, readyAt: entry.readyAt };
      }
    }
    return best ? { slot: best.slot, entity: best.entity } : undefined;
  }

  private positionRackItem(station: StationRuntime, slot: number, entity: EntityRuntime): EntityRuntime {
    const spec = station.spec;
    if (spec.kind !== 'rack') return entity;
    const perBay = spec.levels * spec.slotsPerBay;
    const bay = Math.floor(slot / perBay);
    const rem = slot % perBay;
    const level = Math.floor(rem / spec.slotsPerBay);
    const posInBay = rem % spec.slotsPerBay;
    const lx = (bay - (spec.bays - 1) / 2) * 1.15 + (posInBay - (spec.slotsPerBay - 1) / 2) * 0.36;
    const ly = 0.12 + level * 0.65;
    const [x, y, z] = spec.pose.position;
    const ry = spec.pose.rotation[1];
    const wx = x + lx * Math.cos(ry);
    const wz = z - lx * Math.sin(ry);
    const updated: EntityRuntime = {
      ...entity,
      nodeId: spec.id,
      stateCode: stateCodes[station.state],
      position: [wx, y + ly, wz],
      rotation: spec.pose.rotation,
    };
    this.activeEntities.set(updated.entityId, updated);
    return updated;
  }

  private transfer(station: StationRuntime): void {
    const { spec } = station;
    const last = spec.kind === 'queue' && spec.discipline === 'LIFO';
    const readyRack = spec.kind === 'rack' ? this.earliestReadyRackSlot(station) : undefined;
    const entity = spec.kind === 'queue'
      ? station.buffer[last ? station.buffer.length - 1 : 0]
      : spec.kind === 'rack'
        ? readyRack?.entity
        : station.blockedOutbound;
    if (!entity) return;
    if (station.belt && !station.belt.running) return;

    const outlet = this.selectOutlet(station, entity);
    if (!outlet) {
      this.setState(station, station.reliability && !station.reliability.available ? 'down' : 'blocked');
      if (spec.kind === 'logic' && spec.logicType === 'Decide') {
        station.next?.waitingUpstream.add(station);
      } else {
        for (const candidate of station.outlets) candidate.target.waitingUpstream.add(station);
      }
      return;
    }

    const target = outlet.target;
    if (target.spec.kind === 'logic' && target.spec.logicType === 'ReleaseResource') {
      const pool = this.pools.get(target.spec.poolId ?? '');
      if (!pool) throw new Error('Missing resource pool for ' + target.spec.id);
      pool.assertCanRelease(entity.entityId, target.spec.quantity ?? 1);
    }
    for (const candidate of station.outlets) candidate.target.waitingUpstream.delete(station);
    if (spec.kind === 'queue') {
      if (last) station.buffer.pop();
      else station.buffer.shift();
      this.positionQueueItems(station);
    } else if (spec.kind === 'rack' && readyRack) {
      station.rackSlots!.delete(readyRack.slot);
    } else {
      if (station.belt) {
        this.advanceBelt(station);
        station.belt.items.shift();
      }
      station.blockedOutbound = undefined;
      station.active = undefined;
    }
    this.stats.updateWip(spec.id, -1);
    this.stats.recordStationDeparture(spec.id);

    if (outlet.transportPoolId && this.fleets.has(outlet.transportPoolId)) {
      target.reservedIncoming++;
      this.dispatchTransport(outlet.transportPoolId, entity, station, target);
    } else {
      this.accept(target, entity);
    }
    for (const waiting of station.waitingUpstream) this.transfers.add(waiting);

    if (spec.kind === 'source') {
      this.setState(station, 'idle');
      if (station.generated < (spec.maxEntities ?? Infinity)) {
        const delay = this.sampleDuration(station, spec.interarrival);
        this.schedule(station, 'arrival', delay, () => this.arrive(station));
      }
    } else if (spec.kind === 'queue') {
      this.setState(station, 'idle');
      if (station.buffer.length > 0) this.transfers.add(station);
    } else if (spec.kind === 'rack') {
      const nextReady = this.earliestReadyRackSlot(station);
      if (nextReady) {
        this.transfers.add(station);
      } else {
        this.setState(station, station.rackSlots!.size > 0 ? 'idle' : 'starved');
      }
    } else if (station.belt) {
      this.planBelt(station);
    } else if (station.pockets) {
      this.indexTable(station);
    } else if (station.buffer.length && (spec.kind === 'separator' || spec.kind === 'logic' && spec.logicType === 'Split')) {
      this.output(station, station.buffer.shift()!);
    } else if (spec.kind === 'processor') {
      this.updateProcessor(station);
    } else {
      this.setState(station, 'starved');
    }
  }

  private accept(station: StationRuntime, entity: EntityRuntime): void {
    const { spec } = station;
    if (spec.kind === 'sink') {
      this.activeEntities.delete(entity.entityId);
      this.stats.recordDeparture(spec.id, this.simTime - entity.createdAt);
      this.recordTrace('sink', spec.id, `Completed #${entity.entityId} (${entity.entityType})`);
      return;
    }

    this.stats.updateWip(spec.id, 1);
    const moved = this.atStation(entity, station);
    if (spec.kind === 'queue') {
      station.buffer.push(moved);
      this.positionQueueItems(station);
      this.transfers.add(station);
    } else if (spec.kind === 'rack') {
      const cap = spec.bays * spec.levels * spec.slotsPerBay;
      let freeSlot = 0;
      while (freeSlot < cap && station.rackSlots!.has(freeSlot)) freeSlot++;
      const positioned = this.positionRackItem(station, freeSlot, moved);
      const dwell = spec.dwellTime ? this.sampleDuration(station, spec.dwellTime) : 0;
      const readyAt = this.simTime + dwell;
      station.rackSlots!.set(freeSlot, { entity: positioned, readyAt });
      this.setState(station, 'idle');
      if (dwell <= 0) {
        this.transfers.add(station);
      } else {
        this.schedule(station, 'rack-release', dwell, () => {
          this.recordTrace('rack-release', spec.id, `Slot ${freeSlot} ready (#${positioned.entityId})`);
          this.transfers.add(station);
        });
      }
    } else if (spec.kind === 'processor') {
      station.active = moved;
      const requirement = spec.requiredResource;
      if (requirement) {
        this.setState(station, 'idle');
        this.pools.get(requirement.poolId)!.acquire({
          owner: moved.entityId, quantity: requirement.quantity, priority: 0, start: () => this.startProcessor(station),
        });
      } else {
        this.startProcessor(station);
      }
    } else if (station.belt) {
      this.advanceBelt(station);
      station.belt.items.push({entity: moved, distance: 0});
      this.planBelt(station);
    } else if (station.pockets) {
      station.pockets.set(0, moved);
      this.positionRotaryPockets(station);
      this.indexTable(station);
    } else {
      this.manufacture(station, moved);
    }
  }

  private startProcessor(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'processor') return;
    const currentType = station.active?.entityType;
    const needsSetup = Boolean(spec.setupTime) && (
      !spec.changeoverOnly ||
      (station.lastEntityType !== undefined && station.lastEntityType !== currentType)
    );
    station.lastEntityType = currentType;
    if (needsSetup && spec.setupTime) {
      const delay = this.sampleDuration(station, spec.setupTime);
      this.recordTrace('setup', spec.id, `Changeover to ${currentType ?? 'default'} (${delay.toFixed(1)}s)`);
      this.startWork(station, 'setup', delay, () => this.process(station));
    } else {
      this.process(station);
    }
  }

  private process(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'processor') return;
    const delay = this.sampleDuration(station, spec.processTime);
    this.startWork(station, 'processing', delay, () => {
      station.blockedOutbound = station.active;
      this.recordTrace('process-complete', spec.id, `Finished #${station.active?.entityId ?? '?'}`);
      this.transfers.add(station);
      const requirement = spec.requiredResource;
      if (requirement) this.pools.get(requirement.poolId)!.release(station.active!.entityId, requirement.quantity);
    });
  }

  private startWork(station: StationRuntime, state: StationState, remaining: number, finish: () => void): void {
    station.work = { state, remaining, generation: 0, finish };
    this.updateProcessor(station);
  }

  private updateProcessor(station: StationRuntime): void {
    if (station.spec.kind !== 'processor') return;
    const controller = station.reliability!;
    const work = station.work;
    const keepWorking = controller.onShift && controller.failed &&
      station.spec.reliability?.preemptActive === false && work?.due !== undefined;
    if (!controller.available && !keepWorking) {
      // The current timestamp closes the interval in which this work was earned.
      // Keep its already-due completion, even when the next shift never opens.
      if (work?.due !== undefined && work.due > this.simTime) {
        work.remaining = Math.max(0, work.due - this.simTime);
        work.due = undefined;
        work.generation++;
      }
      this.setState(station, 'down');
      return;
    }
    if (!work) {
      this.setState(station, station.blockedOutbound ? 'blocked' : station.active ? 'idle' : 'starved');
      this.wakeUpstream(station);
      return;
    }
    this.setState(station, work.state);
    if (work.due !== undefined) return;
    const generation = ++work.generation;
    work.due = this.simTime + work.remaining;
    this.schedule(station, work.state + '-complete', work.remaining, () => {
      if (generation !== work.generation) return;
      station.work = undefined;
      work.finish();
    });
  }

  private wakeUpstream(station: StationRuntime): void {
    for (const waiting of station.waitingUpstream) this.transfers.add(waiting);
  }

  private output(station: StationRuntime, entity: EntityRuntime): void {
    station.active = entity;
    station.blockedOutbound = entity;
    this.transfers.add(station);
  }

  private manufacture(station: StationRuntime, entity: EntityRuntime): void {
    const spec = station.spec;
    if (spec.kind !== 'combiner' && spec.kind !== 'separator' && spec.kind !== 'logic') return;
    const operation = spec.kind === 'logic' ? spec.logicType : spec.kind === 'combiner' ? 'Batch' : 'Split';
    const count = spec.kind === 'combiner' ? spec.batchSize :
      spec.kind === 'separator' ? spec.splitCount : spec.quantity ?? 1;
    if (operation === 'Batch') {
      station.buffer.push(entity);
      if (station.buffer.length < count) {
        this.setState(station, 'starved');
        return;
      }
    }
    station.active = entity;
    this.setState(station, 'processing');
    const finish = () => {
      if (operation === 'Batch') {
        const [first, ...consumed] = station.buffer.splice(0);
        for (const item of consumed) {
          this.activeEntities.delete(item.entityId);
          for (const pool of this.pools.values()) pool.mergeOwnership(item.entityId, first.entityId);
        }
        this.stats.updateWip(spec.id, -consumed.length);
        this.output(station, first);
      } else {
        if (operation === 'Split') {
          for (let i = 1; i < count; i++) {
            this.countOperation(this.simTime, 'split', spec.id);
            station.buffer.push(this.atStation({...entity, entityId: this.nextEntityId++}, station));
          }
          this.stats.updateWip(spec.id, count - 1);
        }
        this.output(station, entity);
      }
    };
    if (spec.kind !== 'logic') {
      this.schedule(station, 'process-complete', this.sampleDuration(station, spec.processTime), finish);
      return;
    }
    if (operation === 'Decide') {
      const branches = spec.branches?.length ? spec.branches.map(b => {
        const outlet = station.outlets.find(o => o.id === b.edgeId);
        if (!outlet) throw new Error('Invalid outgoing branch on ' + spec.id);
        return {...outlet, weight:b.weight};
      }) : station.outlets;
      const total = branches.reduce((sum,b) => sum + b.weight, 0);
      if (!(total > 0)) throw new Error('Decide requires a positive outgoing weight at ' + spec.id);
      let choice = station.rng!.nextFloat() * total;
      station.next = branches.find(b => (choice -= b.weight) < 0)!.target;
    } else if (operation === 'AcquireResource' || operation === 'ReleaseResource') {
      const pool = this.pools.get(spec.poolId ?? '');
      if (!pool) throw new Error('Missing resource pool for ' + spec.id);
      if (operation === 'AcquireResource') {
        this.setState(station, 'idle');
        pool.acquire({owner: entity.entityId, quantity: count, priority: 0, start: finish});
        return;
      }
      pool.release(entity.entityId, count);
    }
    finish();
  }

  private positionQueueItems(station: StationRuntime): void {
    const [x, y, z] = station.spec.pose.position;
    const ry = station.spec.pose.rotation[1];
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    const cols = 4;
    const rows = 3;
    const perLayer = cols * rows;
    for (let i = 0; i < station.buffer.length; i++) {
      const layer = Math.floor(i / perLayer);
      const rem = i % perLayer;
      const col = rem % cols;
      const row = Math.floor(rem / cols);
      const lx = (col - 1.5) * 0.34;
      const lz = (row - 1) * 0.28;
      const ly = layer * 0.2;
      const wx = x + lx * cos + lz * sin;
      const wz = z - lx * sin + lz * cos;
      const current = station.buffer[i]!;
      const updated: EntityRuntime = {
        ...current,
        position: [wx, y + ly, wz],
        rotation: station.spec.pose.rotation,
      };
      station.buffer[i] = updated;
      this.activeEntities.set(updated.entityId, updated);
    }
  }

  private positionRotaryPockets(station: StationRuntime): void {
    const spec = station.spec;
    if (spec.kind !== 'rotaryTable' || !station.pockets) return;
    const [x, y, z] = spec.pose.position;
    const ry = spec.pose.rotation[1];
    const radius = 0.83;
    const count = Math.max(1, spec.stations);
    for (const [pocket, item] of station.pockets) {
      const angle = ry + (2 * Math.PI * pocket) / count;
      const updated: EntityRuntime = {
        ...item,
        position: [x + radius * Math.cos(angle), y + 0.055, z + radius * Math.sin(angle)],
        rotation: [0, -angle, 0],
      };
      station.pockets.set(pocket, updated);
      this.activeEntities.set(updated.entityId, updated);
    }
  }

  private indexTable(station: StationRuntime): void {
    const spec = station.spec;
    if (spec.kind !== 'rotaryTable' || station.indexing || station.blockedOutbound) return;
    const pockets = station.pockets!;
    if (!pockets.size) {
      this.setIndexReady(station, true);
      this.setState(station, 'starved');
      return;
    }
    station.indexing = true;
    this.setIndexReady(station, false);
    this.setState(station, 'processing');
    const cycle = this.sampleDuration(station, spec.dwellTime) + spec.indexTime;
    this.schedule(station, 'index', cycle, () => {
      station.indexing = false;
      const shifted = new Map<number, EntityRuntime>();
      for (const [pocket, item] of pockets) {
        if (pocket + 1 === spec.stations) this.output(station, item);
        else shifted.set(pocket + 1, item);
      }
      station.pockets = shifted;
      this.positionRotaryPockets(station);
      this.wakeUpstream(station);
      this.indexTable(station);
    });
  }

  private setIndexReady(station: StationRuntime, ready: boolean): void {
    if (station.indexReady === ready) return;
    station.indexReady = ready;
    this.tagBus?.writeTag(station.spec.id, 'indexReady', ready);
  }

  private spacing(station: StationRuntime): number {
    if (station.spec.kind !== 'conveyor') throw new Error('Expected conveyor');
    return Math.min(station.spec.length, station.spec.slotSpacing ?? 1);
  }

  private advanceBelt(station: StationRuntime): void {
    const spec = station.spec;
    if (spec.kind !== 'conveyor') return;
    const belt = station.belt!;
    const moving = belt.running && (spec.accumulating || !station.blockedOutbound);
    const travel = moving ? (this.simTime - belt.updated) * spec.speed : 0;
    belt.updated = this.simTime;
    let limit = spec.length;
    const [x,y,z] = spec.pose.position;
    const [rx, ry, rz] = spec.pose.rotation;
    for (const item of belt.items) {
      item.distance = Math.max(0, Math.min(limit, item.distance + travel));
      if (limit - item.distance < Number.EPSILON * Math.max(1, spec.length, this.simTime * spec.speed) * 4) item.distance = limit;
      limit = item.distance - this.spacing(station);
      const d = item.distance;
      const position: [number,number,number] = [
        x + d * Math.cos(ry) * Math.cos(rz),
        y + d * (Math.cos(rx)*Math.sin(rz) + Math.sin(rx)*Math.sin(ry)*Math.cos(rz)),
        z + d * (Math.sin(rx)*Math.sin(rz) - Math.cos(rx)*Math.sin(ry)*Math.cos(rz)),
      ];
      this.activeEntities.set(item.entity.entityId, {...item.entity, position});
    }
  }

  private planBelt(station: StationRuntime): void {
    const spec = station.spec;
    if (spec.kind !== 'conveyor') return;
    const belt = station.belt!;
    const generation = ++belt.generation;
    const head = belt.items[0];
    const tail = belt.items.at(-1);
    const gap = this.spacing(station);
    const tolerance = Number.EPSILON * Math.max(1, spec.length, this.simTime * spec.speed) * 4;
    if (tail && Math.abs(tail.distance - gap) <= tolerance) tail.distance = gap;
    const entry = !!tail && tail.distance < gap;
    const exit = !!head && head.distance >= spec.length;
    if (belt.entryEye !== entry) this.tagBus?.writeTag(spec.id, 'photoeyeEntry', entry);
    if (belt.exitEye !== exit) this.tagBus?.writeTag(spec.id, 'photoeyeExit', exit);
    belt.entryEye = entry;
    belt.exitEye = exit;
    if (exit && belt.running) this.output(station, head.entity);
    this.setState(station, !belt.running ? 'down' : exit ? 'blocked' : head ? 'processing' : 'starved');
    if (!belt.running || !head || (exit && !spec.accumulating)) return;
    const frontDelay = exit ? Infinity : spec.length - head.distance;
    const room = belt.items.length < Math.ceil(spec.length / gap);
    const entryDelay = entry && (room || !exit) ? gap - tail!.distance : Infinity;
    const distance = Math.min(frontDelay, entryDelay);
    if (!Number.isFinite(distance)) return;
    this.schedule(station, 'belt-motion', distance / spec.speed, () => {
      if (generation !== belt.generation) return;
      this.advanceBelt(station);
      this.wakeUpstream(station);
      this.planBelt(station);
    });
  }

  private readCommands(): void {
    if (!this.tagBus) return;
    for (const station of this.conveyors) {
      const command = this.tagBus.readTag(station.spec.id, 'runCmd');
      const running = command === undefined || Boolean(command);
      if (station.belt!.running === running) continue;
      this.advanceBelt(station);
      station.belt!.running = running;
      this.planBelt(station);
      if (running) this.schedule(station, 'run-command', 0, () => this.wakeUpstream(station));
    }
  }
}
