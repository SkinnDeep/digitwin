import { useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { DynamicDrawUsage, type BoxGeometry, type InstancedMesh } from 'three';
import type { PoseBufferStore, PoseFrame } from '../state/poseBufferStore.js';
import { applyPoseBufferToInstancedMesh } from './proceduralPrimitives.js';

const capacity = 2000;

function restOnTransferPlane(geometry: BoxGeometry) {
  geometry.translate(0, 0.09, 0);
}

export function WorkpieceInstances({ poseStore }: { poseStore: PoseBufferStore }) {
  const mesh = useRef<InstancedMesh>(null);
  const previous = useRef<PoseFrame | null>(null);
  const invalidate = useThree((state) => state.invalidate);

  useLayoutEffect(() => {
    mesh.current!.count = 0;
    mesh.current!.instanceMatrix.setUsage(DynamicDrawUsage);
    previous.current = null;
  }, [poseStore]);

  useEffect(() => {
    invalidate();
    return poseStore.subscribe(() => invalidate());
  }, [poseStore, invalidate]);

  useFrame(() => {
    const frame = poseStore.getLatest();
    if (mesh.current && frame !== previous.current) {
      applyPoseBufferToInstancedMesh(mesh.current, frame.buffer, capacity);
      previous.current = frame;
    }
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, capacity]} frustumCulled={false}>
      <boxGeometry args={[0.26, 0.18, 0.24]} onUpdate={restOnTransferPlane} />
      <meshStandardMaterial color="#ffffff" metalness={0.24} roughness={0.45} />
    </instancedMesh>
  );
}
