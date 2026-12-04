import { useEffect, useMemo, useRef, type FC } from 'react';
import { Canvas, createPortal, useThree } from '@react-three/fiber';
import { Bounds, Grid, OrbitControls, TransformControls } from '@react-three/drei';
import type { Pose3D, SimNode } from '@digitwin/des-core';
import { BufferAttribute, BufferGeometry, Color, type Mesh } from 'three';
import type { TessellatedMeshPayload } from '../cad/stepValidation.js';
import type { PoseBufferStore } from '../state/poseBufferStore.js';
import { useStudioStore } from '../state/studioStore.js';
import { buildProceduralNodeGeometry, buildRobotArmGeometry, computeBottleneckColor } from './proceduralPrimitives.js';
import { WorkpieceInstances } from './WorkpieceInstances.js';

function Station({ node }: { node: SimNode }) {
  const mesh = useRef<Mesh>(null!);
  const scene = useThree(state => state.scene);
  const selected = useStudioStore(state => state.selectedNodeId === node.id);
  const station = useStudioStore(state => state.kpiSnapshot?.stations[node.id]);
  const geometry = useMemo(() => buildProceduralNodeGeometry(node), [node]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  function commitPose() {
    const { position, rotation } = mesh.current;
    const pose: Pose3D = {
      ...node.pose,
      position: [position.x, position.y, position.z],
      rotation: [rotation.x, rotation.y, rotation.z],
    };
    if (pose.position.every((value, index) => value === node.pose.position[index]) &&
        pose.rotation.every((value, index) => value === node.pose.rotation[index])) return;
    useStudioStore.getState().editDocument(document => ({
      ...document,
      nodes: document.nodes.map(item => item.id === node.id ? { ...item, pose } : item),
    }));
  }
  return <>
    <mesh ref={mesh} geometry={geometry} position={node.pose.position} rotation={node.pose.rotation}
      scale={node.pose.scale} onClick={event => {
        event.stopPropagation();
        useStudioStore.getState().setSelectedNode(node.id);
      }}>
      <meshStandardMaterial vertexColors roughness={0.55} metalness={0.25}
        color={station ? computeBottleneckColor(station.utilization, station.state) : '#ffffff'}
        emissive={selected ? '#99540c' : '#000000'} emissiveIntensity={0.36} />
    </mesh>
    {selected && createPortal(<TransformControls object={mesh} mode="translate" size={0.65} onMouseUp={commitPose} />, scene)}
  </>;
}

function RobotArm({ pose }: { pose: Pose3D }) {
  const geometry = useMemo(buildRobotArmGeometry, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={pose.position} rotation={pose.rotation} scale={pose.scale}>
    <meshStandardMaterial vertexColors roughness={0.48} metalness={0.24} />
  </mesh>;
}

function ImportedMesh({ data }: { data: TessellatedMeshPayload }) {
  const geometry = useMemo(() => {
    const result = new BufferGeometry();
    result.setAttribute('position', new BufferAttribute(data.positions, 3));
    if (data.indices) result.setIndex(new BufferAttribute(data.indices, 1));
    if (data.normals) result.setAttribute('normal', new BufferAttribute(data.normals, 3));
    else result.computeVertexNormals();
    return result;
  }, [data]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry}>
    <meshStandardMaterial color={data.color ? new Color(...data.color) : '#7598a0'} roughness={0.55} />
  </mesh>;
}

export const Viewport3D: FC<{ poseStore: PoseBufferStore; cadMeshes?: TessellatedMeshPayload[]; cadRevision?: number }> = ({ poseStore, cadMeshes, cadRevision = 0 }) => {
  const document = useStudioStore(state => state.document);
  const loadRevision = useStudioStore(state => state.documentLoadRevision);
  const isRunning = useStudioStore(state => state.playState === 'running');
  return <Canvas dpr={[1, 2]} frameloop={isRunning ? 'always' : 'demand'}
    camera={{ position: [4, 7.8, 13], fov: 36 }} aria-label="3D workcell"
    onPointerMissed={() => useStudioStore.getState().setSelectedNode(null)}>
    <color attach="background" args={['#dce4e6']} />
    <hemisphereLight args={['#ffffff', '#9caeb3', 1.95]} />
    <directionalLight position={[-3, 9, 5]} intensity={2.15} />
    <Grid position={[0, -0.88, 0]} infiniteGrid cellSize={0.5} sectionSize={2}
      cellColor="#b6c5c9" sectionColor="#96abb1" fadeDistance={65} />
    <OrbitControls makeDefault enableDamping={false} maxPolarAngle={Math.PI * 0.48} />
    <Bounds key={`${loadRevision}:${cadRevision}`} fit clip observe margin={1.12}>
      <group>
        {document.nodes.map(node => <Station key={node.id} node={node} />)}
        {document.resources.map(resource =>
          resource.pose && /robot|arm/i.test(resource.name) && <RobotArm key={resource.id} pose={resource.pose} />)}
        {cadMeshes?.map((data, index) => <ImportedMesh key={index} data={data} />)}
      </group>
    </Bounds>
    <WorkpieceInstances poseStore={poseStore} />
  </Canvas>;
};
