import { SimEngine } from './engine.js';
import type { EventTraceEntry, KpiSnapshot, SimModelDocument } from './schema.js';
import { PoseBufferWriter, type TagBusHook } from './telemetry.js';

type TagValue = number | boolean;
type TagWrite = { nodeId: string; property: string; value: TagValue };

export type WorkerInboundMessage =
  | { type: 'LOAD_MODEL'; model: SimModelDocument }
  | { type: 'START'; speed: number; headless?: boolean }
  | { type: 'PAUSE' }
  | { type: 'RESET'; seed?: number }
  | { type: 'FAST_FORWARD'; durationSec: number }
  | { type: 'STEP' }
  | ({ type: 'SET_TAG' } & TagWrite);

export type WorkerOutboundMessage =
  | { type: 'POSE_FRAME'; simTime: number; buffer: Float32Array }
  | { type: 'TRANSPORTER_FRAME'; simTime: number; buffer: Float32Array }
  | { type: 'KPI_SNAPSHOT'; snapshot: KpiSnapshot }
  | { type: 'EVENT_TRACE'; entries: EventTraceEntry[] }
  | { type: 'TAG_OUTPUTS'; writes: TagWrite[] }
  | { type: 'ERROR'; message: string };

const POSE_HZ = 60;
const KPI_INTERVAL_MS = 100;
const MS_PER_SECOND = 1000;

class WorkerTagBus implements TagBusHook {
  private readonly commands = new Map<string, Map<string, TagValue>>();
  readonly writes: TagWrite[] = [];

  readTag(nodeId: string, property: string): TagValue | undefined {
    return this.commands.get(nodeId)?.get(property);
  }

  writeTag(nodeId: string, property: string, value: TagValue): void {
    this.writes.push({ nodeId, property, value });
  }

  setCommand(nodeId: string, property: string, value: TagValue): void {
    let properties = this.commands.get(nodeId);
    if (!properties) {
      properties = new Map();
      this.commands.set(nodeId, properties);
    }
    properties.set(property, value);
  }
}

export class SimWorkerHost {
  private readonly poseWriter = new PoseBufferWriter();
  private engine?: SimEngine;
  private tags?: WorkerTagBus;
  private running = false;
  private speed = 1;
  private headless = false;
  private elapsedMs = 0;
  private startWallMs = 0;
  private startSimTime = 0;
  private nextPose = 1;
  private nextKpi = 1;

  constructor(private readonly postMessage: (msg: WorkerOutboundMessage, transfer?: Transferable[]) => void) {}

  handleMessage(msg: WorkerInboundMessage): void {
    try {
      switch (msg.type) {
        case 'LOAD_MODEL': {
          const tags = new WorkerTagBus();
          this.engine = new SimEngine(msg.model, { tagBus: tags });
          this.tags = tags;
          this.resetClock();
          this.flushTagWrites();
          break;
        }
        case 'START': {
          const engine = this.requireEngine();
          if (!Number.isFinite(msg.speed) || msg.speed <= 0) {
            throw new RangeError('Simulation speed must be finite and positive');
          }
          if (this.headless && !msg.headless) {
            const estimatedPose = Math.floor(this.elapsedMs * POSE_HZ / MS_PER_SECOND);
            this.nextPose = Math.max(this.nextPose, estimatedPose);
            while (this.nextPoseAtMs <= this.elapsedMs) this.nextPose++;
          }
          this.startWallMs = this.elapsedMs;
          this.startSimTime = engine.simTime;
          this.speed = msg.speed;
          this.headless = msg.headless ?? false;
          this.running = true;
          break;
        }
        case 'PAUSE':
          this.running = false;
          break;
        case 'RESET':
          this.requireEngine().reset(msg.seed);
          this.resetClock();
          this.flushTagWrites();
          break;
        case 'FAST_FORWARD': {
          const engine = this.requireEngine();
          if (!Number.isFinite(msg.durationSec) || msg.durationSec <= 0) {
            throw new RangeError('Fast-forward duration must be finite and positive');
          }
          this.running = false;
          engine.runUntil(engine.simTime + msg.durationSec);
          this.startWallMs = this.elapsedMs;
          this.startSimTime = engine.simTime;
          this.emitPoseFrames(engine);
          this.postMessage({ type: 'KPI_SNAPSHOT', snapshot: engine.getKpiSnapshot() });
          this.emitTrace(engine);
          this.flushTagWrites();
          break;
        }
        case 'STEP': {
          const engine = this.requireEngine();
          this.running = false;
          engine.step();
          this.startWallMs = this.elapsedMs;
          this.startSimTime = engine.simTime;
          this.emitPoseFrames(engine);
          this.postMessage({ type: 'KPI_SNAPSHOT', snapshot: engine.getKpiSnapshot() });
          this.emitTrace(engine);
          this.flushTagWrites();
          break;
        }
        case 'SET_TAG':
          if (!this.tags) throw new Error('Load a model before setting tags');
          this.tags.setCommand(msg.nodeId, msg.property, msg.value);
          break;
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  tick(wallDeltaMs: number): void {
    const engine = this.engine;
    if (!this.running || !engine) return;

    try {
      const endWallMs = this.elapsedMs + wallDeltaMs;
      if (!Number.isFinite(endWallMs) || wallDeltaMs < 0) {
        throw new RangeError('Worker tick requires a finite, nonnegative wall-time delta');
      }
      while (true) {
        const poseAtMs = this.headless ? Infinity : this.nextPoseAtMs;
        const kpiAtMs = this.nextKpi * KPI_INTERVAL_MS;
        const sampleAtMs = Math.min(poseAtMs, kpiAtMs);
        if (sampleAtMs > endWallMs) break;

        engine.runUntil(this.simTimeAt(sampleAtMs));
        if (sampleAtMs === poseAtMs) {
          this.nextPose++;
          this.emitPoseFrames(engine);
        }
        if (sampleAtMs === kpiAtMs) {
          this.nextKpi++;
          this.postMessage({ type: 'KPI_SNAPSHOT', snapshot: engine.getKpiSnapshot() });
          this.emitTrace(engine);
        }
      }
      engine.runUntil(this.simTimeAt(endWallMs));
      this.elapsedMs = endWallMs;
      this.flushTagWrites();
    } catch (error) {
      this.running = false;
      this.reportError(error);
    }
  }

  private requireEngine(): SimEngine {
    if (!this.engine) throw new Error('Load a model before controlling the simulation');
    return this.engine;
  }

  private resetClock(): void {
    this.running = false;
    this.elapsedMs = 0;
    this.nextPose = 1;
    this.nextKpi = 1;
  }

  private simTimeAt(wallMs: number): number {
    return this.startSimTime + (wallMs - this.startWallMs) * this.speed / MS_PER_SECOND;
  }

  private get nextPoseAtMs(): number {
    return this.nextPose * MS_PER_SECOND / POSE_HZ;
  }

  private emitPoseFrames(engine: SimEngine): void {
    const buffer = this.poseWriter.write(engine.getActiveEntities());
    this.postMessage({ type: 'POSE_FRAME', simTime: engine.simTime, buffer }, [buffer.buffer]);
    const transporters = engine.getTransporters();
    if (transporters.length > 0) {
      const tBuffer = this.poseWriter.writeTransporters(transporters);
      this.postMessage({ type: 'TRANSPORTER_FRAME', simTime: engine.simTime, buffer: tBuffer }, [tBuffer.buffer]);
    }
  }

  private emitTrace(engine: SimEngine): void {
    const entries = engine.getEventTrace();
    if (entries.length > 0) {
      this.postMessage({ type: 'EVENT_TRACE', entries: [...entries] });
    }
  }

  private flushTagWrites(): void {
    const writes = this.tags?.writes;
    if (writes?.length) this.postMessage({ type: 'TAG_OUTPUTS', writes: writes.splice(0) });
  }

  private reportError(error: unknown): void {
    this.postMessage({ type: 'ERROR', message: error instanceof Error ? error.message : String(error) });
  }
}

export class SimWorkerClient {
  constructor(private readonly worker: Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener'>) {}

  send(message: WorkerInboundMessage): void {
    this.worker.postMessage(message);
  }

  subscribe(listener: (message: WorkerOutboundMessage) => void): () => void {
    const onMessage = (event: MessageEvent<WorkerOutboundMessage>) => listener(event.data);
    this.worker.addEventListener('message', onMessage);
    return () => this.worker.removeEventListener('message', onMessage);
  }
}
