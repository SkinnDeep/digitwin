import {
  PoseBufferWriter,
  SimEngine,
  SimWorkerHost,
  type SimModelDocument,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from '@digitwin/des-core';

export type StudioWorkerInboundMessage =
  | WorkerInboundMessage
  | { type: 'FAST_FORWARD_SHIFT'; model: SimModelDocument; durationSec: number };

const worker = self as unknown as DedicatedWorkerGlobalScope;
const host = new SimWorkerHost((message: WorkerOutboundMessage, transfer = []) => {
  worker.postMessage(message, transfer);
});
const fastForwardPoseWriter = new PoseBufferWriter();

worker.onmessage = (event: MessageEvent<StudioWorkerInboundMessage>) => {
  const message = event.data;
  if (message.type === 'FAST_FORWARD_SHIFT') {
    try {
      host.handleMessage({ type: 'PAUSE' });
      const engine = new SimEngine(message.model);
      engine.runUntil(message.durationSec);
      const buffer = fastForwardPoseWriter.write(engine.getActiveEntities());
      worker.postMessage({ type: 'POSE_FRAME', simTime: engine.simTime, buffer } satisfies WorkerOutboundMessage, [
        buffer.buffer,
      ]);
      worker.postMessage({
        type: 'KPI_SNAPSHOT',
        snapshot: engine.getKpiSnapshot(),
      } satisfies WorkerOutboundMessage);
    } catch (error) {
      worker.postMessage({
        type: 'ERROR',
        message: error instanceof Error ? error.message : String(error),
      } satisfies WorkerOutboundMessage);
    }
    return;
  }

  host.handleMessage(message);
};

let lastTick = performance.now();
worker.setInterval(() => {
  const now = performance.now();
  host.tick(now - lastTick);
  lastTick = now;
}, 1000 / 60);
