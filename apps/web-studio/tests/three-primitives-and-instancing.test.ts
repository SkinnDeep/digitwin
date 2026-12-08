import { expect, it } from 'vitest';
import * as THREE from 'three';
import { POSE_STRIDE } from '@digitwin/des-core';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';
import { buildProceduralNodeGeometry, buildRobotArmGeometry, applyPoseBufferToInstancedMesh, computeBottleneckColor } from '../src/three/proceduralPrimitives.js';

it('builds finite equipment geometry and aligns conveyor deck with simulated travel', () => {
  const model = createManufacturingWorkcellModel();
  for (const node of model.nodes) {
    const geometry = buildProceduralNodeGeometry(node);
    geometry.computeBoundingBox();
    expect(geometry.getAttribute('position').count).toBeGreaterThan(0);
    expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count);
    expect(geometry.boundingBox!.isEmpty()).toBe(false);
    if (node.kind === 'conveyor') {
      expect(geometry.boundingBox!.min.x).toBeCloseTo(0);
      expect(geometry.boundingBox!.max.x).toBeCloseTo(node.length);
    }
    geometry.dispose();
  }
  expect(buildRobotArmGeometry().getAttribute('position').count).toBeGreaterThan(0);
});

it('clamps to physical capacity, applies streamed rotations and translations, and clears stale instances', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1001);
  const data = new Float32Array(1200 * POSE_STRIDE + 3);
  data.set([14, 3, 1, -2, 0, Math.PI / 2, 0, 1]);
  expect(applyPoseBufferToInstancedMesh(mesh, data, 2000)).toBe(1001);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  const point = new THREE.Vector3(1, 0, 0).applyMatrix4(matrix);
  expect(point.x).toBeCloseTo(3);
  expect(point.z).toBeCloseTo(-3);
  expect(applyPoseBufferToInstancedMesh(mesh, data.subarray(0, 9), 1001)).toBe(1);
  expect(applyPoseBufferToInstancedMesh(mesh, data, 0)).toBe(0);
  expect(mesh.count).toBe(0);
});

it('distinguishes blocked, down, and high utilization from normal operation', () => {
  const colors = ['down', 'blocked', 'idle'].map(state => computeBottleneckColor(0.1, state as 'down' | 'blocked' | 'idle'));
  colors.push(computeBottleneckColor(0.95, 'processing'));
  expect(new Set(colors).size).toBe(4);
});

it('builds distinct finite geometries for combiner, separator, and logic nodes and tints instances by stateCode', () => {
  const extraNodes = [
    { id: 'comb', name: 'Combiner', kind: 'combiner' as const, batchSize: 4, processTime: { type: 'constant' as const, value: 2 }, pose: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] } },
    { id: 'sep', name: 'Separator', kind: 'separator' as const, splitCount: 2, processTime: { type: 'constant' as const, value: 2 }, pose: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] } },
    { id: 'log', name: 'Decide', kind: 'logic' as const, logicType: 'Decide' as const, pose: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] } },
  ];
  for (const node of extraNodes) {
    const geom = buildProceduralNodeGeometry(node);
    expect(geom.getAttribute('position').count).toBeGreaterThan(0);
    expect(geom.getAttribute('color').count).toBe(geom.getAttribute('position').count);
    geom.dispose();
  }

  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
  const data = new Float32Array([
    1, 0, 0, 0, 0, 0, 0, 1, // processing
    2, 1, 0, 0, 0, 0, 0, 4, // down
  ]);
  expect(applyPoseBufferToInstancedMesh(mesh, data, 4)).toBe(2);
  const c0 = new THREE.Color();
  const c1 = new THREE.Color();
  mesh.getColorAt(0, c0);
  mesh.getColorAt(1, c1);
  expect(c0.getHex()).not.toBe(c1.getHex());
});
