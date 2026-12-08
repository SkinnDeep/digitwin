import { POSE_STRIDE, type SimNode, type StationState } from '@digitwin/des-core';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const paint = '#7396a2';
const steel = '#b9c7cb';
const frame = '#485c64';
const rubber = '#344247';
const amber = '#d97706';

// The simulation's local y=0 is the material transfer plane.
function equipment() {
  const pieces: THREE.BufferGeometry[] = [];
  function add(geometry: THREE.BufferGeometry, x: number, y: number, z: number, color: string) {
    geometry.translate(x, y, z);
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(geometry);
  }
  function box(w: number, h: number, d: number, x: number, y: number, z: number, color = paint) {
    add(new THREE.BoxGeometry(w, h, d), x, y, z, color);
  }
  function cylinder(r: number, h: number, x: number, y: number, z: number, color = steel) {
    add(new THREE.CylinderGeometry(r, r, h, 32), x, y, z, color);
  }
  function finish() {
    const combined = mergeGeometries(pieces);
    for (const piece of pieces) piece.dispose();
    return combined;
  }
  return { box, add, cylinder, finish };
}

export function buildProceduralNodeGeometry(node: SimNode): THREE.BufferGeometry {
  const { box, add, cylinder, finish } = equipment();
  if (node.kind === 'conveyor') {
    const length = node.length;
    box(length, 0.12, 0.65, length / 2, -0.09, 0, rubber);
    const rollers = Math.max(2, Math.min(128, Math.floor(length / 0.22)));
    const radius = Math.min(0.075, length / (rollers * 2));
    for (let i = 0; i < rollers; i++) {
      const roller = new THREE.CylinderGeometry(radius, radius, 0.64, 12).rotateX(Math.PI / 2);
      add(roller, (i + 0.5) * length / rollers, -radius, 0, steel);
    }
    for (const z of [-0.36, 0.36]) {
      box(length, 0.18, 0.07, length / 2, -0.11, z);
      for (const x of [length * 0.12, length * 0.88]) {
        box(Math.min(0.09, length * 0.2), 0.72, 0.09, x, -0.51, z, frame);
      }
    }
  } else if (node.kind === 'rotaryTable') {
    cylinder(0.72, 0.65, 0, -0.54, 0, paint);
    cylinder(1.18, 0.16, 0, -0.14, 0, frame);
    cylinder(1.14, 0.06, 0, -0.035, 0);
    cylinder(0.25, 0.09, 0, 0.045, 0, paint);
    const visibleStations = Math.min(256, node.stations);
    for (let i = 0; i < visibleStations; i++) {
      const angle = 2 * Math.PI * i / visibleStations;
      cylinder(0.16, 0.06, 0.83 * Math.cos(angle), 0.025, 0.83 * Math.sin(angle), rubber);
    }
  } else if (node.kind === 'processor') {
    box(1.42, 0.68, 1, 0, -0.52, 0);
    box(1.48, 0.12, 1.08, 0, -0.12, 0, steel);
    box(1.05, 0.06, 0.64, 0, -0.03, 0, rubber);
    // Rear safety fence leaves the material transfer path unobstructed.
    for (const x of [-0.66, 0.66]) box(0.055, 0.84, 0.055, x, 0.33, -0.51, frame);
    for (let i = 0; i <= 5; i++) box(1.32, 0.018, 0.02, 0, i * 0.14, -0.51, steel);
    for (let i = -4; i <= 4; i++) box(0.014, 0.7, 0.02, i * 0.14, 0.35, -0.51, steel);
  } else if (node.kind === 'combiner') {
    box(1.5, 0.68, 1.15, 0, -0.52, 0, paint);
    box(1.56, 0.12, 1.2, 0, -0.12, 0, steel);
    for (const z of [-0.52, 0.52]) box(0.11, 0.92, 0.11, 0, 0.38, z, frame);
    box(0.24, 0.16, 1.18, 0, 0.88, 0, frame);
    box(0.45, 0.14, 0.55, 0, 0.64, 0, amber);
  } else if (node.kind === 'separator') {
    box(1.48, 0.68, 1.25, 0, -0.52, 0, paint);
    box(1.54, 0.12, 1.3, 0, -0.12, 0, steel);
    box(0.5, 0.18, 0.14, 0.18, 0.03, 0, frame);
    for (const z of [-0.36, 0.36]) box(0.95, 0.08, 0.06, 0.25, -0.01, z, steel);
  } else if (node.kind === 'logic') {
    cylinder(0.15, 0.12, 0, -0.82, 0, frame);
    box(0.18, 0.72, 0.18, 0, -0.42, 0, paint);
    box(0.24, 0.14, 0.24, 0, 0.02, 0, amber);
  } else if (node.kind === 'rack') {
    const bays = Math.max(1, node.bays);
    const levels = Math.max(1, node.levels);
    const totalWidth = Math.max(1.15, bays * 1.15);
    const topY = Math.max(1.0, levels * 0.65 + 0.35);
    const uprightH = topY + 0.88;
    const uprightY = (topY - 0.88) / 2;
    for (let b = 0; b <= bays; b++) {
      const ux = (b - bays / 2) * 1.15;
      for (const z of [-0.38, 0.38]) {
        box(0.06, uprightH, 0.06, ux, uprightY, z, paint);
      }
      box(0.04, 0.05, 0.76, ux, -0.78, 0, frame);
      for (let lvl = 0; lvl < levels; lvl++) {
        box(0.03, 0.04, 0.72, ux, 0.08 + lvl * 0.65, 0, frame);
      }
    }
    for (let lvl = 0; lvl < levels; lvl++) {
      const yBeam = 0.08 + lvl * 0.65;
      for (const z of [-0.36, 0.36]) {
        box(totalWidth, 0.08, 0.05, 0, yBeam, z, amber);
      }
      box(totalWidth - 0.04, 0.04, 0.72, 0, 0.1 + lvl * 0.65, 0, steel);
    }
  } else {
    const width = node.kind === 'queue' ? 1.8 : 0.9;
    box(width, 0.72, 0.9, 0, -0.51, 0, paint);
    box(width, 0.14, 0.9, 0, -0.08, 0, steel);
    for (const z of [-0.42, 0.42]) box(width, 0.22, 0.065, 0, 0.04, z, frame);
    if (node.kind === 'source' || node.kind === 'sink') {
      box(0.06, 0.22, 0.84, (node.kind === 'source' ? -1 : 1) * (width / 2 - 0.03), 0.04, 0);
    }
  }
  return finish();
}

export function buildRobotArmGeometry(): THREE.BufferGeometry {
  const { add, box, cylinder, finish } = equipment();
  cylinder(0.38, 0.64, 0, -0.55, 0, frame);
  cylinder(0.29, 0.27, 0, -0.1, 0, paint);
  const points = [new THREE.Vector3(0, 0.04, 0), new THREE.Vector3(-0.24, 0.89, 0.27),
    new THREE.Vector3(0.09, 0.73, 0.96), new THREE.Vector3(0.09, 0.45, 1.15)];
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!;
    const end = points[i]!;
    const axis = end.clone().sub(start);
    const link = new THREE.CylinderGeometry(0.09, 0.14, axis.length(), 12);
    link.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    const center = start.clone().lerp(end, 0.5);
    add(link, center.x, center.y, center.z, paint);
    add(new THREE.SphereGeometry(0.145, 16, 12), start.x, start.y, start.z, frame);
  }
  box(0.25, 0.14, 0.18, 0.09, 0.42, 1.15, steel);
  for (const x of [0, 0.18]) box(0.04, 0.14, 0.08, x, 0.31, 1.15, rubber);
  return finish();
}

export function computeBottleneckColor(utilization: number, state: StationState): string {
  if (state === 'down') return '#e06b58';
  if (state === 'blocked') return '#ffba58';
  if (utilization >= 0.85) return '#e8ca88';
  return '#ffffff';
}

const INSTANCE_STATE_COLORS = [
  new THREE.Color('#d9a664'), // 0: idle
  new THREE.Color('#e0b052'), // 1: processing
  new THREE.Color('#e67339'), // 2: blocked
  new THREE.Color('#c7a96b'), // 3: starved
  new THREE.Color('#c94040'), // 4: down
  new THREE.Color('#4d86ba'), // 5: setup
] as const;

const transform = new THREE.Object3D();

export function applyPoseBufferToInstancedMesh(mesh: THREE.InstancedMesh, buffer: Float32Array, maxCapacity: number): number {
  const count = Math.max(0, Math.min(mesh.instanceMatrix.count, Math.floor(maxCapacity), Math.floor(buffer.length / POSE_STRIDE)));
  for (let i = 0; i < count; i++) {
    const off = i * POSE_STRIDE;
    transform.position.set(buffer[off + 1]!, buffer[off + 2]!, buffer[off + 3]!);
    transform.rotation.set(buffer[off + 4]!, buffer[off + 5]!, buffer[off + 6]!);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    const code = Math.round(buffer[off + 7] ?? 0);
    const tint = INSTANCE_STATE_COLORS[code] ?? INSTANCE_STATE_COLORS[0];
    mesh.setColorAt(i, tint);
  }
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return count;
}

const TRANSPORTER_BUSY_COLOR = new THREE.Color('#f59e0b');
const TRANSPORTER_IDLE_COLOR = new THREE.Color('#64748b');

/**
 * Builds grounded (+X forward) vehicle/operator geometries aligned with SimEngine's floor-to-carry coordinates.
 */
export function buildTransporterGeometry(kind: 'agv' | 'forklift' | 'operator'): THREE.BufferGeometry {
  const { box, cylinder, finish } = equipment();
  if (kind === 'agv') {
    // Grounded chassis on y = -0.88 floor with telescoping lift deck under carried box (y = 0.34)
    box(0.84, 0.22, 0.56, 0, -0.71, 0, amber);
    box(0.76, 0.08, 0.48, 0, -0.56, 0, frame);
    box(0.28, 0.84, 0.24, 0, -0.1, 0, steel);
    box(0.46, 0.05, 0.38, 0, 0.31, 0, paint);
    box(0.1, 0.1, 0.14, 0.39, -0.58, 0, '#0f172a');
    for (const x of [-0.26, 0.26]) {
      for (const z of [-0.27, 0.27]) {
        box(0.16, 0.12, 0.06, x, -0.82, z, rubber);
      }
    }
  } else if (kind === 'forklift') {
    // Counterweight chassis, ROPS canopy, vertical mast (+X front), twin forks under y = 0.34 carry height
    box(0.72, 0.42, 0.64, -0.22, -0.57, 0, amber);
    box(0.32, 0.22, 0.58, -0.44, -0.26, 0, '#d97706');
    for (const x of [-0.48, 0.08]) {
      for (const z of [-0.26, 0.26]) {
        box(0.05, 0.85, 0.05, x, 0.06, z, frame);
      }
    }
    box(0.64, 0.05, 0.58, -0.2, 0.5, 0, frame);
    for (const z of [-0.18, 0.18]) {
      box(0.07, 1.38, 0.07, 0.22, -0.14, z, frame);
      box(0.54, 0.04, 0.08, 0.52, 0.31, z, steel);
    }
    box(0.06, 0.44, 0.5, 0.26, 0.14, 0, steel);
    for (const x of [-0.42, 0.16]) {
      for (const z of [-0.32, 0.32]) {
        cylinder(0.13, 0.09, x, -0.75, z, rubber);
      }
    }
  } else {
    // Grounded industrial operator silhouette (boots, safety-vest torso, hard-hat, carry tray facing +X)
    for (const z of [-0.1, 0.1]) {
      box(0.16, 0.09, 0.11, 0.02, -0.835, z, rubber);
      box(0.12, 0.54, 0.11, 0, -0.52, z, frame);
    }
    box(0.24, 0.52, 0.36, 0, 0.01, 0, amber);
    box(0.18, 0.22, 0.18, 0, 0.38, 0, '#e5c19c');
    box(0.22, 0.1, 0.22, 0.02, 0.52, 0, '#facc15');
    for (const z of [-0.18, 0.18]) {
      box(0.32, 0.08, 0.08, 0.14, 0.18, z, amber);
    }
    box(0.28, 0.04, 0.34, 0.26, 0.3, 0, steel);
  }
  return finish();
}

export function applyTransporterBufferToInstancedMesh(
  mesh: THREE.InstancedMesh,
  buffer: Float32Array,
  filterKindCode: number,
  maxInstances: number,
): number {
  const totalRows = Math.floor(buffer.length / POSE_STRIDE);
  const limit = Math.max(0, Math.min(mesh.instanceMatrix.count, Math.floor(maxInstances)));
  let matched = 0;

  for (let i = 0; i < totalRows && matched < limit; i++) {
    const off = i * POSE_STRIDE;
    const stateCode = Math.round(buffer[off + 7] ?? 0);
    const kindCode = Math.floor(stateCode / 10);
    if (kindCode !== filterKindCode) continue;

    transform.position.set(buffer[off + 1]!, buffer[off + 2]!, buffer[off + 3]!);
    transform.rotation.set(buffer[off + 4]!, buffer[off + 5]!, buffer[off + 6]!);
    transform.updateMatrix();
    mesh.setMatrixAt(matched, transform.matrix);
    const busy = stateCode % 10 === 1;
    mesh.setColorAt(matched, busy ? TRANSPORTER_BUSY_COLOR : TRANSPORTER_IDLE_COLOR);
    matched += 1;
  }

  mesh.count = matched;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return matched;
}
