import type { KpiSnapshot, StationKpi, StationState } from './schema.js';

interface StationStats {
  state: StationState;
  since: number;
  durations: Record<StationState, number>;
  throughput: number;
  wip: number;
}

export class StationStatsTracker {
  private readonly stations = new Map<string, StationStats>();
  private readonly leadTimeSamples: number[] = [];
  private leadTimeCount = 0;
  private leadTimeSum = 0;
  private lastStateUpdateTime = 0;

  constructor(nodeIds: string[]) {
    for (const nodeId of nodeIds) {
      this.stations.set(nodeId, {
        state: 'idle',
        since: 0,
        durations: { processing: 0, idle: 0, blocked: 0, starved: 0, down: 0, setup: 0 },
        throughput: 0,
        wip: 0,
      });
    }
  }

  private station(nodeId: string): StationStats {
    const station = this.stations.get(nodeId);
    if (!station) throw new RangeError(`Unknown station "${nodeId}"`);
    return station;
  }

  private validateTime(now: number): void {
    if (!Number.isFinite(now) || now < this.lastStateUpdateTime) {
      throw new RangeError(`Stats time must be finite and at least ${this.lastStateUpdateTime}`);
    }
  }

  setState(nodeId: string, state: StationState, now: number): void {
    const station = this.station(nodeId);
    this.validateTime(now);
    this.lastStateUpdateTime = now;
    if (station.state === state) return;
    station.durations[station.state] += now - station.since;
    station.state = state;
    station.since = now;
  }

  recordStationDeparture(nodeId: string): void {
    this.station(nodeId).throughput++;
  }

  /** Record a departure from the model at a sink, including the sink's station count. */
  recordDeparture(nodeId: string, leadTime: number): void {
    this.recordStationDeparture(nodeId);
    this.leadTimeCount++;
    this.leadTimeSum += leadTime;
    if (this.leadTimeSamples.length < 200_000) this.leadTimeSamples.push(leadTime);
  }

  getLeadTimeTotals(): { count: number; sum: number } {
    return { count: this.leadTimeCount, sum: this.leadTimeSum };
  }

  updateWip(nodeId: string, delta: number): void {
    this.station(nodeId).wip += delta;
  }

  snapshot(now: number): KpiSnapshot {
    this.validateTime(now);
    let totalWip = 0;
    let utilizationSum = 0;
    const entries: Array<[string, StationKpi]> = [];
    for (const [nodeId, station] of this.stations) {
      const stateDurations = { ...station.durations };
      stateDurations[station.state] += now - station.since;
      const utilization = now > 0 ? stateDurations.processing / now : 0;
      const availability = now > 0 ? (now - stateDurations.down) / now : 0;
      entries.push([nodeId, {
        nodeId,
        state: station.state,
        stateDurations,
        utilization,
        availability,
        throughputCount: station.throughput,
        wipCount: station.wip,
      }]);
      totalWip += station.wip;
      utilizationSum += utilization;
    }

    return {
      simTime: now,
      totalThroughput: this.leadTimeCount,
      totalWip,
      // Processing time over elapsed time is the OEE proxy until rate and quality are modeled.
      oee: this.stations.size > 0 ? utilizationSum / this.stations.size : 0,
      meanLeadTime: this.leadTimeCount > 0 ? this.leadTimeSum / this.leadTimeCount : 0,
      leadTimeSamples: [...this.leadTimeSamples],
      stations: Object.fromEntries(entries),
    };
  }
}
