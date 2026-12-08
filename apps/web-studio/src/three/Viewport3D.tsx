import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { Canvas, createPortal, useFrame, useThree } from '@react-three/fiber';
import { Bounds, Grid, Html, Line, OrbitControls, TransformControls } from '@react-three/drei';
import type { Pose3D, SimNode, StationState } from '@digitwin/des-core';
import { BufferAttribute, BufferGeometry, Color, TextureLoader, type Group, type Mesh, type Texture } from 'three';
import type { TessellatedMeshPayload } from '../cad/stepValidation.js';
import { connectFlowEdge } from '../flow/flowSync.js';
import type { PoseBufferStore } from '../state/poseBufferStore.js';
import { transporterBufferStore } from '../state/poseBufferStore.js';
import { useStudioStore, type FloorOverlay } from '../state/studioStore.js';
import { buildProceduralNodeGeometry, buildRobotArmGeometry, computeBottleneckColor } from './proceduralPrimitives.js';
import { TransporterInstances } from './TransporterInstances.js';
import { WorkpieceInstances } from './WorkpieceInstances.js';

type TransformMode = 'translate' | 'rotate';
type ViewPreset = 'iso' | 'top' | 'front';

const BEACON_COLORS: Record<StationState, string> = {
  processing: '#2f9e5b',
  idle: '#7a8794',
  blocked: '#d97706',
  starved: '#b89f48',
  down: '#c93b3b',
  setup: '#3b82f6',
};

function exitAnchor(node: SimNode): [number, number, number] {
  const [x, y, z] = node.pose.position;
  if (node.kind === 'conveyor') {
    const [, ry, rz] = node.pose.rotation;
    return [
      x + node.length * Math.cos(ry) * Math.cos(rz),
      y + 0.08,
      z - node.length * Math.sin(ry) * Math.cos(rz),
    ];
  }
  return [x, y + 0.08, z];
}

function entryAnchor(node: SimNode): [number, number, number] {
  const [x, y, z] = node.pose.position;
  return [x, y + 0.08, z];
}

function FlowConnectors() {
  const nodes = useStudioStore((state) => state.document.nodes);
  const edges = useStudioStore((state) => state.document.edges);

  const lines = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return edges
      .filter((edge) => edge.kind === 'material')
      .flatMap((edge) => {
        const from = byId.get(edge.from);
        const to = byId.get(edge.to);
        if (!from || !to) return [];
        const start = exitAnchor(from);
        const end = entryAnchor(to);
        const mid: [number, number, number] = [
          (start[0] + end[0]) / 2,
          (start[1] + end[1]) / 2,
          (start[2] + end[2]) / 2,
        ];
        const yaw = Math.atan2(end[0] - start[0], end[2] - start[2]);
        return [{ id: edge.id, start, end, mid, yaw, hasTransport: Boolean(edge.transportPoolId) }];
      });
  }, [nodes, edges]);

  return (
    <>
      {lines.map((line) => (
        <group key={line.id}>
          {line.hasTransport ? (
            <Line
              points={[line.start, line.end]}
              color="#d97706"
              lineWidth={2}
              dashed
              dashSize={0.28}
              gapSize={0.14}
            />
          ) : (
            <Line points={[line.start, line.end]} color="#3a6678" lineWidth={1.6} />
          )}
          <mesh position={line.mid} rotation={[Math.PI / 2, 0, -line.yaw]}>
            <coneGeometry args={[0.07, 0.18, 8]} />
            <meshBasicMaterial color={line.hasTransport ? '#d97706' : '#3a6678'} />
          </mesh>
        </group>
      ))}
    </>
  );
}

function Station({
  node,
  transformMode,
  snap,
  connectSourceId,
  showLabels,
  onSelectStation,
  onDraggingChange,
}: {
  node: SimNode;
  transformMode: TransformMode;
  snap: boolean;
  connectSourceId: string | null;
  showLabels: boolean;
  onSelectStation: (nodeId: string) => void;
  onDraggingChange: (dragging: boolean) => void;
}) {
  const mesh = useRef<Mesh>(null!);
  const scene = useThree((state) => state.scene);
  const selected = useStudioStore((state) => state.selectedNodeId === node.id);
  const station = useStudioStore((state) => state.kpiSnapshot?.stations[node.id]);
  const isConnectSource = connectSourceId === node.id;
  const geometry = useMemo(() => buildProceduralNodeGeometry(node), [node]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  function commitPose() {
    onDraggingChange(false);
    const { position, rotation } = mesh.current;
    const pose: Pose3D = {
      ...node.pose,
      position: [Number(position.x.toFixed(3)), Number(position.y.toFixed(3)), Number(position.z.toFixed(3))],
      rotation: [Number(rotation.x.toFixed(4)), Number(rotation.y.toFixed(4)), Number(rotation.z.toFixed(4))],
    };
    if (
      pose.position.every((value, index) => value === node.pose.position[index]) &&
      pose.rotation.every((value, index) => value === node.pose.rotation[index])
    ) {
      return;
    }
    useStudioStore.getState().editDocument((document) => ({
      ...document,
      nodes: document.nodes.map((item) => (item.id === node.id ? { ...item, pose } : item)),
    }));
  }

  const beaconColor = station ? BEACON_COLORS[station.state] : '#7a8794';

  return (
    <>
      <group>
        <mesh
          ref={mesh}
          geometry={geometry}
          position={node.pose.position}
          rotation={node.pose.rotation}
          scale={node.pose.scale}
          onClick={(event) => {
            event.stopPropagation();
            onSelectStation(node.id);
          }}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.55}
            metalness={0.25}
            color={station ? computeBottleneckColor(station.utilization, station.state) : '#ffffff'}
            emissive={isConnectSource ? '#1d6fa5' : selected ? '#99540c' : '#000000'}
            emissiveIntensity={isConnectSource ? 0.5 : 0.36}
          />
        </mesh>
        <mesh position={[node.pose.position[0], node.pose.position[1] + 0.85, node.pose.position[2]]}>
          <sphereGeometry args={[0.08, 12, 10]} />
          <meshBasicMaterial color={beaconColor} />
        </mesh>
        {showLabels && (
          <Html
            position={[node.pose.position[0], node.pose.position[1] + 1.12, node.pose.position[2]]}
            center
            distanceFactor={14}
            style={{ pointerEvents: 'none' }}
          >
            <div className={`dt-3d-label${selected ? ' is-selected' : ''}`}>
              <span>{node.name}</span>
              {station && <strong>{Math.round(station.utilization * 100)}%</strong>}
            </div>
          </Html>
        )}
      </group>
      {selected &&
        createPortal(
          <TransformControls
            object={mesh}
            mode={transformMode}
            size={0.65}
            translationSnap={snap ? 0.5 : null}
            rotationSnap={snap ? Math.PI / 12 : null}
            onMouseDown={() => onDraggingChange(true)}
            onMouseUp={commitPose}
          />,
          scene,
        )}
    </>
  );
}

function RobotArm({ resourceId, pose }: { resourceId: string; pose: Pose3D }) {
  const groupRef = useRef<Group>(null);
  const geometry = useMemo(buildRobotArmGeometry, []);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(({ clock }) => {
    const group = groupRef.current;
    if (!group) return;
    const kpi = useStudioStore.getState().kpiSnapshot;
    const isBusy =
      (kpi?.resources?.[resourceId]?.busy ?? 0) > 0 ||
      useStudioStore
        .getState()
        .document.nodes.some(
          (n) =>
            n.kind === 'processor' &&
            n.requiredResource?.poolId === resourceId &&
            kpi?.stations[n.id]?.state === 'processing',
        );
    const baseRy = pose.rotation[1];
    const targetRy = isBusy ? baseRy + Math.sin(clock.elapsedTime * 2.4) * 0.65 : baseRy;
    group.rotation.y += (targetRy - group.rotation.y) * 0.25;
  });

  return (
    <group ref={groupRef} position={pose.position} rotation={pose.rotation} scale={pose.scale}>
      <mesh geometry={geometry}>
        <meshStandardMaterial vertexColors roughness={0.48} metalness={0.24} />
      </mesh>
    </group>
  );
}

function FloorplanDecal({ overlay }: { overlay: FloorOverlay }) {
  const invalidate = useThree((state) => state.invalidate);
  const [texture, setTexture] = useState<Texture | null>(null);

  useEffect(() => {
    let active = true;
    let loaded: Texture | null = null;
    const loader = new TextureLoader();
    loader.load(
      overlay.url,
      (tex) => {
        if (!active) {
          tex.dispose();
          return;
        }
        loaded = tex;
        setTexture(tex);
        invalidate();
      },
      undefined,
      () => {
        if (active) setTexture(null);
      },
    );
    return () => {
      active = false;
      loaded?.dispose();
    };
  }, [overlay.url, invalidate]);

  if (!overlay.visible || !texture) return null;
  return (
    <mesh position={[0, -0.87, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow={false}>
      <planeGeometry args={[overlay.widthMeters, overlay.heightMeters]} />
      <meshBasicMaterial map={texture} transparent opacity={0.78} depthWrite={false} />
    </mesh>
  );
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
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={data.color ? new Color(...data.color) : '#7598a0'} roughness={0.55} />
    </mesh>
  );
}

function CameraPresetRig({
  preset,
  presetTick,
  orbitRef,
}: {
  preset: ViewPreset;
  presetTick: number;
  orbitRef: React.MutableRefObject<{ target: { set: (x: number, y: number, z: number) => void }; update: () => void } | null>;
}) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    if (presetTick === 0) return;
    if (preset === 'top') {
      camera.position.set(0, 18, 0.01);
    } else if (preset === 'front') {
      camera.position.set(0, 3.2, 16);
    } else {
      camera.position.set(4, 7.8, 13);
    }
    orbitRef.current?.target.set(0, 0, 0);
    orbitRef.current?.update();
    invalidate();
  }, [preset, presetTick, camera, orbitRef, invalidate]);

  return null;
}

export const Viewport3D: FC<{
  poseStore: PoseBufferStore;
  transporterStore?: PoseBufferStore;
  cadMeshes?: TessellatedMeshPayload[];
  cadRevision?: number;
}> = ({
  poseStore,
  transporterStore = transporterBufferStore,
  cadMeshes,
  cadRevision = 0,
}) => {
  const document = useStudioStore((state) => state.document);
  const loadRevision = useStudioStore((state) => state.documentLoadRevision);
  const isRunning = useStudioStore((state) => state.playState === 'running');
  const floorOverlay = useStudioStore((state) => state.floorOverlay);
  const toggleFloorOverlay = useStudioStore((state) => state.toggleFloorOverlay);

  const [transformMode, setTransformMode] = useState<TransformMode>('translate');
  const [snap, setSnap] = useState(true);
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(true);
  const [viewPreset, setViewPreset] = useState<ViewPreset>('iso');
  const [presetTick, setPresetTick] = useState(0);
  const [fitTick, setFitTick] = useState(0);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const orbitRef = useRef<any>(null);

  const handleSelectStation = (nodeId: string) => {
    if (connectMode) {
      if (!connectSourceId) {
        setConnectSourceId(nodeId);
        useStudioStore.getState().setSelectedNode(nodeId);
        return;
      }
      if (connectSourceId !== nodeId) {
        useStudioStore.getState().editDocument((doc) => connectFlowEdge(doc, connectSourceId, nodeId));
      }
      setConnectSourceId(null);
      useStudioStore.getState().setSelectedNode(nodeId);
      return;
    }
    useStudioStore.getState().setSelectedNode(nodeId);
  };

  const applyPreset = (next: ViewPreset) => {
    setViewPreset(next);
    setPresetTick((t) => t + 1);
  };

  return (
    <div className="dt-viewport-wrap">
      <div className="dt-3d-hud" role="toolbar" aria-label="3D Viewport Controls">
        <button
          type="button"
          className={`dt-hud-btn${transformMode === 'translate' ? ' is-active' : ''}`}
          onClick={() => setTransformMode('translate')}
        >
          Move
        </button>
        <button
          type="button"
          className={`dt-hud-btn${transformMode === 'rotate' ? ' is-active' : ''}`}
          onClick={() => setTransformMode('rotate')}
        >
          Rotate
        </button>
        <label className="dt-hud-check">
          <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
          <span>Snap</span>
        </label>
        <button
          type="button"
          className={`dt-hud-btn${connectMode ? ' is-active' : ''}`}
          onClick={() => {
            setConnectMode((prev) => !prev);
            setConnectSourceId(null);
          }}
        >
          {connectMode ? (connectSourceId ? 'Click Target…' : 'Click Source…') : 'Connect'}
        </button>
        <button type="button" className="dt-hud-btn" onClick={() => applyPreset('iso')}>
          Iso
        </button>
        <button type="button" className="dt-hud-btn" onClick={() => applyPreset('top')}>
          Top
        </button>
        <button type="button" className="dt-hud-btn" onClick={() => applyPreset('front')}>
          Front
        </button>
        <button type="button" className="dt-hud-btn" onClick={() => setFitTick((t) => t + 1)}>
          Fit
        </button>
        <button
          type="button"
          className={`dt-hud-btn${showLabels ? ' is-active' : ''}`}
          onClick={() => setShowLabels((prev) => !prev)}
        >
          Labels
        </button>
        {floorOverlay && (
          <button
            type="button"
            className={`dt-hud-btn${floorOverlay.visible ? ' is-active' : ''}`}
            onClick={toggleFloorOverlay}
          >
            Floorplan
          </button>
        )}
      </div>

      <Canvas
        dpr={[1, 2]}
        frameloop={isRunning ? 'always' : 'demand'}
        camera={{ position: [4, 7.8, 13], fov: 36 }}
        aria-label="3D workcell"
        onPointerMissed={() => {
          setConnectSourceId(null);
          useStudioStore.getState().setSelectedNode(null);
        }}
      >
        <color attach="background" args={['#dce4e6']} />
        <hemisphereLight args={['#ffffff', '#9caeb3', 1.95]} />
        <directionalLight position={[-3, 9, 5]} intensity={2.15} />
        <Grid
          position={[0, -0.88, 0]}
          infiniteGrid
          cellSize={0.5}
          sectionSize={2}
          cellColor="#b6c5c9"
          sectionColor="#96abb1"
          fadeDistance={65}
        />
        {floorOverlay && <FloorplanDecal overlay={floorOverlay} />}
        <OrbitControls ref={orbitRef} makeDefault enableDamping={false} maxPolarAngle={Math.PI * 0.48} />
        <CameraPresetRig preset={viewPreset} presetTick={presetTick} orbitRef={orbitRef} />
        <Bounds key={`${loadRevision}:${cadRevision}:${fitTick}`} fit clip observe margin={1.12}>
          <group>
            {document.nodes.map((node) => (
              <Station
                key={node.id}
                node={node}
                transformMode={transformMode}
                snap={snap}
                connectSourceId={connectSourceId}
                showLabels={showLabels}
                onSelectStation={handleSelectStation}
                onDraggingChange={(dragging) => {
                  if (orbitRef.current) orbitRef.current.enabled = !dragging;
                }}
              />
            ))}
            {document.resources.map(
              (resource) =>
                resource.pose &&
                /robot|arm/i.test(resource.name) && (
                  <RobotArm key={resource.id} resourceId={resource.id} pose={resource.pose} />
                ),
            )}
            <FlowConnectors />
            {cadMeshes?.map((data, index) => <ImportedMesh key={index} data={data} />)}
          </group>
        </Bounds>
        <WorkpieceInstances poseStore={poseStore} />
        <TransporterInstances transporterStore={transporterStore} />
      </Canvas>
    </div>
  );
};
