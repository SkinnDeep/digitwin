import {
  SimWorkerHost,
  type SimModelDocument,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from '@digitwin/des-core';

export type StudioWorkerInboundMessage =
  | WorkerInboundMessage
  | { type: 'FAST_FORWARD_SHIFT'; model?: SimModelDocument; durationSec: number };

const worker = self as unknown as DedicatedWorkerGlobalScope;
const host = new SimWorkerHost((message: WorkerOutboundMessage, transfer = []) => {
  worker.postMessage(message, transfer);
});

worker.onmessage = (event: MessageEvent<StudioWorkerInboundMessage>) => {
  const message = event.data;
  if (message.type === 'FAST_FORWARD_SHIFT') {
    host.handleMessage({ type: 'FAST_FORWARD', durationSec: message.durationSec });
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
