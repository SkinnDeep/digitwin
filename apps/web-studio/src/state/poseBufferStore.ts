import { POSE_STRIDE } from '@digitwin/des-core';

export interface PoseFrame {
  simTime: number;
  buffer: Float32Array;
  count: number;
}

export class PoseBufferStore {
  private latest: PoseFrame = { simTime: 0, buffer: new Float32Array(0), count: 0 };

  updateFrame(simTime: number, buffer: Float32Array): void {
    this.latest = { simTime, buffer, count: Math.floor(buffer.length / POSE_STRIDE) };
  }

  getLatest(): PoseFrame {
    return this.latest;
  }
}

export const poseBufferStore = new PoseBufferStore();
