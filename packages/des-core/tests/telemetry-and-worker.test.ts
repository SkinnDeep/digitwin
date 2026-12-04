import { describe, expect, it } from 'vitest';
import type { SimModelDocument } from '../src/schema.js';
import { PoseBufferWriter } from '../src/telemetry.js';
import { SimWorkerClient, SimWorkerHost, type WorkerOutboundMessage } from '../src/worker.js';

const model: SimModelDocument = {
  schemaVersion: '1.0.0',
  metadata: { name: 'W', units: 'meters', seed: 1 },
  nodes: [
    { id: 'src', name: 'S', kind: 'source', maxEntities: 1, interarrival: { type: 'constant', value: 1 },
      pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
    { id: 'c1', name: 'C', kind: 'conveyor', length: 3, speed: 1, accumulating: false,
      pose: { position: [1, 0, 0], rotation: [0, 0, 0] } },
    { id: 'sink', name: 'K', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
  ],
  edges: [
    { id: 'e1', from: 'src', to: 'c1', kind: 'material' },
    { id: 'e2', from: 'c1', to: 'sink', kind: 'material' },
  ],
  resources: [],
  plcTags: [],
  experiments: [],
};

describe('PoseBufferWriter & SimWorkerHost', () => {
  it('round-trips all eight pose fields in order', () => {
    const writer = new PoseBufferWriter();
    const pose = { entityId: 7, position: [1.5, 0.75, -2], rotation: [0, 1.5, 0], stateCode: 2 } as const;
    const buffer = writer.write([pose]);
    expect([...buffer]).toEqual([7, 1.5, 0.75, -2, 0, 1.5, 0, 2]);
    expect(PoseBufferWriter.decode(buffer)).toEqual([pose]);
    expect(PoseBufferWriter.decode(writer.write([]))).toEqual([]);
  });

  it('uses wall time for both rates and transfers each pose buffer independently', () => {
    const sent: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost((message, transfer) => {
      if (message.type === 'POSE_FRAME') expect(transfer).toEqual([message.buffer.buffer]);
      sent.push(structuredClone(message, { transfer }));
      if (message.type === 'POSE_FRAME') expect(message.buffer.byteLength).toBe(0);
    });
    host.handleMessage({ type: 'LOAD_MODEL', model });
    host.handleMessage({ type: 'START', speed: 10 });
    host.tick(7);
    host.tick(10);
    expect(sent.filter(message => message.type === 'POSE_FRAME')).toHaveLength(1);
    expect(sent.filter(message => message.type === 'KPI_SNAPSHOT')).toHaveLength(0);
    host.tick(83);
    const poses = sent.filter(message => message.type === 'POSE_FRAME');
    expect(poses).toHaveLength(6);
    for (const [index, pose] of poses.entries()) {
      expect(pose.simTime).toBeCloseTo((index + 1) / 6);
      expect(pose.buffer.length).toBe(8);
    }
    expect(new Set(poses.map(pose => pose.buffer.buffer)).size).toBe(6);
    expect(sent.filter(message => message.type === 'KPI_SNAPSHOT').map(message => message.snapshot.simTime)).toEqual([1]);
  });

  it('advances KPIs and reports tag writes in headless mode while the conveyor obeys SET_TAG', () => {
    const sent: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost(message => sent.push(message));
    host.handleMessage({ type: 'LOAD_MODEL', model });
    host.handleMessage({ type: 'SET_TAG', nodeId: 'c1', property: 'runCmd', value: false });
    host.handleMessage({ type: 'START', speed: 30, headless: true });
    host.tick(200);
    expect(sent.some(message => message.type === 'POSE_FRAME')).toBe(false);
    const snapshots = () => sent.flatMap(message => message.type === 'KPI_SNAPSHOT' ? [message.snapshot] : []);
    expect(snapshots().map(snapshot => [snapshot.simTime, snapshot.totalThroughput])).toEqual([[3, 0], [6, 0]]);
    host.handleMessage({ type: 'SET_TAG', nodeId: 'c1', property: 'runCmd', value: true });
    host.tick(100);
    expect(snapshots().at(-1)?.totalThroughput).toBe(1);
    expect(sent.flatMap(message => message.type === 'TAG_OUTPUTS' ? message.writes : []))
      .toContainEqual({ nodeId: 'c1', property: 'photoeyeExit', value: true });
  });

  it('pauses wall-time advancement and restarts the clock on reset', () => {
    const sent: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost(message => sent.push(message));
    host.handleMessage({ type: 'START', speed: 1 });
    expect(sent.at(-1)?.type).toBe('ERROR');
    host.handleMessage({ type: 'LOAD_MODEL', model });
    host.handleMessage({ type: 'START', speed: 1, headless: true });
    host.tick(75);
    host.handleMessage({ type: 'PAUSE' });
    host.tick(100);
    host.handleMessage({ type: 'START', speed: 1, headless: true });
    host.tick(25);
    host.handleMessage({ type: 'RESET', seed: 2 });
    host.tick(100);
    host.handleMessage({ type: 'START', speed: 2, headless: true });
    host.tick(100);
    expect(sent.flatMap(message => message.type === 'KPI_SNAPSHOT' ? [message.snapshot.simTime] : []))
      .toEqual([0.1, 0.2]);
  });

  it('resumes pose sampling after headless mode without replaying elapsed frames', () => {
    const sent: WorkerOutboundMessage[] = [];
    const host = new SimWorkerHost(message => sent.push(message));
    const poseTimes = () => sent.flatMap(message => message.type === 'POSE_FRAME' ? [message.simTime] : []);
    host.handleMessage({ type: 'LOAD_MODEL', model });
    host.handleMessage({ type: 'START', speed: 1 });
    host.tick(31 * 1000 / 60);
    expect(poseTimes()).toHaveLength(31);

    host.handleMessage({ type: 'START', speed: 1, headless: true });
    host.handleMessage({ type: 'START', speed: 1 });
    host.tick(0);
    expect(poseTimes()).toHaveLength(31);

    host.handleMessage({ type: 'START', speed: 1, headless: true });
    host.tick(1001);
    host.handleMessage({ type: 'START', speed: 1 });
    host.tick(17);
    expect(poseTimes()).toHaveLength(32);
    expect(poseTimes().at(-1)).toBeCloseTo(92 / 60);
  });

  it('sends protocol commands and unsubscribes from worker responses', () => {
    const endpoint = Object.assign(new EventTarget(), {
      postMessage: (message: unknown) => endpoint.dispatchEvent(new MessageEvent('message', { data: message })),
    });
    const client = new SimWorkerClient(endpoint);
    const sent: unknown[] = [];
    const unsubscribe = client.subscribe(message => sent.push(message));
    endpoint.dispatchEvent(new MessageEvent('message', { data: { type: 'ERROR', message: 'first' } }));
    unsubscribe();
    endpoint.dispatchEvent(new MessageEvent('message', { data: { type: 'ERROR', message: 'second' } }));
    const commands: unknown[] = [];
    endpoint.addEventListener('message', event => commands.push((event as MessageEvent).data));
    client.send({ type: 'PAUSE' });
    expect(sent).toEqual([{ type: 'ERROR', message: 'first' }]);
    expect(commands).toEqual([{ type: 'PAUSE' }]);
  });
});
