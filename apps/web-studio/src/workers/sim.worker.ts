import { SimWorkerHost, type WorkerInboundMessage, type WorkerOutboundMessage } from '@digitwin/des-core';

const worker = self as unknown as DedicatedWorkerGlobalScope;
const host = new SimWorkerHost((message: WorkerOutboundMessage, transfer = []) => {
  worker.postMessage(message, transfer);
});

worker.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  host.handleMessage(event.data);
};

let lastTick = performance.now();
worker.setInterval(() => {
  const now = performance.now();
  host.tick(now - lastTick);
  lastTick = now;
}, 1000 / 60);
