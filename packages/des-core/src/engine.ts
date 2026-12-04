import { sampleDistribution, type DistributionSpec } from './distributions.js';
import { EventQueue, SimClock } from './heap.js';
import { SeededRng } from './rng.js';
import type { KpiSnapshot, SimModelDocument, SimNode, StationState } from './schema.js';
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

interface StationRuntime {
  spec: SimNode;
  rng?: SeededRng;
  state: StationState;
  next?: StationRuntime;
  waitingUpstream: Set<StationRuntime>;
  buffer: EntityRuntime[];
  blockedOutbound?: EntityRuntime;
  active?: EntityRuntime;
  generated: number;
}

interface ResourceRequest {
  quantity: number;
  priority: number;
  start: () => void;
}

class ResourcePool {
  private readonly waiting: ResourceRequest[] = [];

  constructor(private available: number) {}

  acquire(request: ResourceRequest): void {
    const index = this.waiting.findIndex((waiting) => waiting.priority > request.priority);
    if (index < 0) this.waiting.push(request);
    else this.waiting.splice(index, 0, request);
    this.grantAvailable();
  }

  release(quantity: number): void {
    this.available += quantity;
    this.grantAvailable();
  }

  private grantAvailable(): void {
    while (this.waiting.length > 0 && this.waiting[0].quantity <= this.available) {
      const request = this.waiting.shift()!;
      this.available -= request.quantity;
      request.start();
    }
  }
}

const MAX_OPERATIONS_PER_TIMESTAMP = 100_000;

const stateCodes: Record<StationState, number> = {
  idle: 0, processing: 1, blocked: 2, starved: 3, down: 4, setup: 5,
};

export class SimEngine {
  private readonly events = new EventQueue();
  private readonly clock = new SimClock();
  private readonly stations = new Map<string, StationRuntime>();
  private readonly pools = new Map<string, ResourcePool>();
  private readonly activeEntities = new Map<number, EntityRuntime>();
  private readonly transfers = new Set<StationRuntime>();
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
    this.activeEntities.clear();
    this.transfers.clear();
    this.nextEntityId = 1;
    this.operationTime = 0;
    this.operationsAtTime = 0;
    this.operationLimitError = undefined;
    this.stats = new StationStatsTracker(this.doc.nodes.map((node) => node.id));

    const rng = new SeededRng(seed);
    let nextStream = 0;
    for (const spec of this.doc.nodes) {
      // Deterministic queues and sinks do not consume stream IDs.
      const stationRng = spec.kind === 'source' || spec.kind === 'processor'
        ? rng.fork(nextStream++)
        : undefined;
      this.stations.set(spec.id, {
        spec, rng: stationRng, state: 'idle',
        waitingUpstream: new Set(), buffer: [], generated: 0,
      });
    }
    for (const edge of this.doc.edges) {
      if (edge.kind !== 'material') continue;
      const from = this.stations.get(edge.from)!;
      // Ordinary stations have one outlet. Branch selection belongs to Decide.
      from.next ??= this.stations.get(edge.to)!;
    }
    for (const resource of this.doc.resources) {
      this.pools.set(resource.id, new ResourcePool(resource.capacity));
    }
    for (const station of this.stations.values()) {
      if (station.spec.kind === 'source' && station.spec.maxEntities !== 0) {
        this.schedule(station, 'arrival', 0, () => this.arrive(station));
      } else if (station.spec.kind === 'processor') {
        this.setState(station, 'starved');
      }
    }
  }

  get simTime(): number {
    return this.clock.now;
  }

  step(): boolean {
    if (this.operationLimitError) throw this.operationLimitError;
    const event = this.events.peek();
    if (!event) return false;
    this.countOperation(event.timestamp, event.type, event.nodeId);
    this.events.pop();
    this.clock.advanceTo(event.timestamp);
    (event.payload as () => void)();
    // Process same-time transfers iteratively, including any released upstream capacity.
    for (const station of this.transfers) {
      this.countOperation(this.simTime, 'material transfer', station.spec.id);
      this.transfers.delete(station);
      this.transfer(station);
    }
    return true;
  }

  runUntil(targetTime: number): void {
    if (this.operationLimitError) throw this.operationLimitError;
    if (!Number.isFinite(targetTime) || targetTime < this.simTime) {
      throw new RangeError('Simulation target must be finite and at least the current time');
    }
    let next = this.events.peek();
    while (next && next.timestamp <= targetTime) {
      this.step();
      next = this.events.peek();
    }
    this.clock.advanceTo(targetTime);
  }

  getKpiSnapshot(): KpiSnapshot {
    return this.stats.snapshot(this.simTime);
  }

  getLeadTimeTotals(): { count: number; sum: number } {
    return this.stats.getLeadTimeTotals();
  }

  getActiveEntities(): ReadonlyArray<EntityRuntime> {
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

  private schedule(station: StationRuntime, type: string, delay: number, action: () => void): void {
    const timestamp = this.simTime + delay;
    if (!Number.isFinite(timestamp) || delay < 0) {
      throw new RangeError(`Invalid ${type} duration for station "${station.spec.id}"`);
    }
    this.events.push({ timestamp, priority: 0, type, nodeId: station.spec.id, payload: action });
  }

  private sampleDuration(station: StationRuntime, spec: DistributionSpec): number {
    const duration = sampleDistribution(spec, station.rng!);
    if (!Number.isFinite(duration) || duration < 0) {
      throw new RangeError(`Expected a finite, nonnegative duration for station "${station.spec.id}"`);
    }
    return duration;
  }

  private arrive(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'source') return;
    const entity = this.atStation({
      entityId: this.nextEntityId++, entityType: spec.entityType ?? 'default', createdAt: this.simTime,
    }, station);
    station.generated++;
    this.stats.updateWip(spec.id, 1);
    station.active = entity;
    station.blockedOutbound = entity;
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
      case 'queue': return station.buffer.length < station.spec.capacity;
      case 'processor': return station.active === undefined;
      default: return false;
    }
  }

  private transfer(station: StationRuntime): void {
    const { spec, next } = station;
    const last = spec.kind === 'queue' && spec.discipline === 'LIFO';
    const entity = spec.kind === 'queue'
      ? station.buffer[last ? station.buffer.length - 1 : 0]
      : station.blockedOutbound;
    if (!entity) return;
    if (!next || !this.canAccept(next)) {
      this.setState(station, 'blocked');
      next?.waitingUpstream.add(station);
      return;
    }

    next.waitingUpstream.delete(station);
    if (spec.kind === 'queue') {
      if (last) station.buffer.pop();
      else station.buffer.shift();
    } else {
      station.blockedOutbound = undefined;
      station.active = undefined;
    }
    this.stats.updateWip(spec.id, -1);
    this.stats.recordStationDeparture(spec.id);
    this.accept(next, entity);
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
    } else {
      this.setState(station, 'starved');
    }
  }

  private accept(station: StationRuntime, entity: EntityRuntime): void {
    const { spec } = station;
    if (spec.kind === 'sink') {
      this.activeEntities.delete(entity.entityId);
      this.stats.recordDeparture(spec.id, this.simTime - entity.createdAt);
      return;
    }

    this.stats.updateWip(spec.id, 1);
    const moved = this.atStation(entity, station);
    if (spec.kind === 'queue') {
      station.buffer.push(moved);
      this.transfers.add(station);
    } else if (spec.kind === 'processor') {
      station.active = moved;
      const requirement = spec.requiredResource;
      if (requirement) {
        this.setState(station, 'idle');
        this.pools.get(requirement.poolId)!.acquire({
          quantity: requirement.quantity, priority: 0, start: () => this.startProcessor(station),
        });
      } else {
        this.startProcessor(station);
      }
    }
  }

  private startProcessor(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'processor') return;
    if (spec.setupTime) {
      const delay = this.sampleDuration(station, spec.setupTime);
      this.setState(station, 'setup');
      this.schedule(station, 'setup-complete', delay, () => this.process(station));
    } else {
      this.process(station);
    }
  }

  private process(station: StationRuntime): void {
    const { spec } = station;
    if (spec.kind !== 'processor') return;
    const delay = this.sampleDuration(station, spec.processTime);
    this.setState(station, 'processing');
    this.schedule(station, 'process-complete', delay, () => {
      station.blockedOutbound = station.active;
      this.transfers.add(station);
      const requirement = spec.requiredResource;
      if (requirement) this.pools.get(requirement.poolId)!.release(requirement.quantity);
    });
  }
}
