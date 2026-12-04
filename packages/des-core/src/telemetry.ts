import type { EntityRuntime } from './engine.js';
import { POSE_STRIDE } from './schema.js';

export type { TagBusHook } from './engine.js';

type PoseFields = Pick<EntityRuntime, 'entityId' | 'position' | 'rotation' | 'stateCode'>;

export class PoseBufferWriter {
  write(entities: ReadonlyArray<PoseFields>): Float32Array<ArrayBuffer> {
    // Give every frame its own backing store for transfer to the main thread.
    const buffer = new Float32Array(entities.length * POSE_STRIDE);
    let offset = 0;
    for (const { entityId, position, rotation, stateCode } of entities) {
      buffer[offset++] = entityId;
      buffer.set(position, offset);
      offset += position.length;
      buffer.set(rotation, offset);
      offset += rotation.length;
      buffer[offset++] = stateCode;
    }
    return buffer;
  }

  static decode(buffer: Float32Array): Array<{
    entityId: number;
    position: [number, number, number];
    rotation: [number, number, number];
    stateCode: number;
  }> {
    if (buffer.length % POSE_STRIDE !== 0) throw new RangeError('Incomplete pose record');

    const poses: ReturnType<typeof PoseBufferWriter.decode> = [];
    for (let offset = 0; offset < buffer.length; offset += POSE_STRIDE) {
      poses.push({
        entityId: buffer[offset],
        position: [buffer[offset + 1], buffer[offset + 2], buffer[offset + 3]],
        rotation: [buffer[offset + 4], buffer[offset + 5], buffer[offset + 6]],
        stateCode: buffer[offset + 7],
      });
    }
    return poses;
  }
}
