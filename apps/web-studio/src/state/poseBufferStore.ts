import { POSE_STRIDE } from '@digitwin/des-core';

export interface PoseFrame {
  simTime: number;
  buffer: Float32Array;
  count: number;
}

export class PoseBufferStore {
  private latest: PoseFrame = { simTime: 0, buffer: new Float32Array(0), count: 0 };
  private readonly listeners = new Set<() => void>();

  updateFrame(simTime: number, buffer: Float32Array): void {
    this.latest = { simTime, buffer, count: Math.floor(buffer.length / POSE_STRIDE) };
    for (const listener of this.listeners) {
      listener();
    }
  }

  getLatest(): PoseFrame {
    return this.latest;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const poseBufferStore = new PoseBufferStore();
export const transporterBufferStore = new PoseBufferStore();
