import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { DynamicDrawUsage, type InstancedMesh } from 'three';
import type { PoseBufferStore, PoseFrame } from '../state/poseBufferStore.js';
import { applyTransporterBufferToInstancedMesh, buildTransporterGeometry } from './proceduralPrimitives.js';

const MAX_VEHICLES = 128;

interface FleetMeshProps {
  kind: 'agv' | 'forklift' | 'operator';
  kindCode: number;
  transporterStore: PoseBufferStore;
}

function FleetMesh({ kind, kindCode, transporterStore }: FleetMeshProps) {
  const meshRef = useRef<InstancedMesh>(null);
  const previous = useRef<PoseFrame | null>(null);
  const invalidate = useThree((state) => state.invalidate);

  const geometry = useMemo(() => buildTransporterGeometry(kind), [kind]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    if (meshRef.current) {
      meshRef.current.count = 0;
      meshRef.current.instanceMatrix.setUsage(DynamicDrawUsage);
    }
    previous.current = null;
  }, [transporterStore]);

  useEffect(() => {
    invalidate();
    return transporterStore.subscribe(() => invalidate());
  }, [transporterStore, invalidate]);

  useFrame(() => {
    const frame = transporterStore.getLatest();
    if (meshRef.current && frame !== previous.current) {
      applyTransporterBufferToInstancedMesh(meshRef.current, frame.buffer, kindCode, MAX_VEHICLES);
      previous.current = frame;
    }
  });

  return (
    <instancedMesh ref={meshRef} args={[geometry, undefined, MAX_VEHICLES]} frustumCulled={false}>
      <meshStandardMaterial vertexColors metalness={0.22} roughness={0.5} />
    </instancedMesh>
  );
}

export function TransporterInstances({ transporterStore }: { transporterStore: PoseBufferStore }) {
  return (
    <group>
      <FleetMesh kind="agv" kindCode={0} transporterStore={transporterStore} />
      <FleetMesh kind="forklift" kindCode={1} transporterStore={transporterStore} />
      <FleetMesh kind="operator" kindCode={2} transporterStore={transporterStore} />
    </group>
  );
}
