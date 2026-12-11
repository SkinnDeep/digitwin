import {
  validateModel,
  type ResourcePool,
  type SimModelDocument,
  type SimNode,
  type VehicleKind,
} from '@digitwin/des-core';
import { connectFlowEdge } from '../flow/flowSync.js';

export type CreatableNodeKind =
  | 'source'
  | 'queue'
  | 'processor'
  | 'conveyor'
  | 'rotaryTable'
  | 'combiner'
  | 'separator'
  | 'rack'
  | 'sink';

const KIND_PREFIX: Record<CreatableNodeKind, string> = {
  source: 'src',
  queue: 'queue',
  processor: 'proc',
  conveyor: 'conv',
  rotaryTable: 'rotary',
  combiner: 'comb',
  separator: 'sep',
  rack: 'rack',
  sink: 'sink',
};

const KIND_LABEL: Record<CreatableNodeKind, string> = {
  source: 'Source',
  queue: 'Queue',
  processor: 'Processor',
  conveyor: 'Conveyor',
  rotaryTable: 'Rotary Table',
  combiner: 'Combiner',
  separator: 'Separator',
  rack: 'Storage Rack',
  sink: 'Sink',
};

export function nextEntityId(doc: SimModelDocument, prefix: string): string {
  const ids = new Set([
    ...doc.nodes.map((n) => n.id),
    ...doc.edges.map((e) => e.id),
    ...doc.resources.map((r) => r.id),
    ...doc.plcTags.map((t) => t.id),
    ...doc.experiments.map((x) => x.id),
  ]);
  let idx = 1;
  while (ids.has(`${prefix}-${idx}`)) idx++;
  return `${prefix}-${idx}`;
}

function buildNodeByKind(
  id: string,
  name: string,
  kind: CreatableNodeKind,
  x: number,
  z: number,
): SimNode {
  const pose = { position: [x, 0, z] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] };
  const flowPosition = { x: Math.round(x * 120), y: Math.round(z * 120) };
  switch (kind) {
    case 'source':
      return {
        id,
        name,
        kind: 'source',
        pose,
        flowPosition,
        interarrival: { type: 'exponential', rate: 1 / 8 },
        entityType: 'Part',
      };
    case 'queue':
      return {
        id,
        name,
        kind: 'queue',
        pose,
        flowPosition,
        capacity: 15,
        discipline: 'FIFO',
      };
    case 'processor':
      return {
        id,
        name,
        kind: 'processor',
        pose,
        flowPosition,
        processTime: { type: 'constant', value: 5 },
      };
    case 'conveyor':
      return {
        id,
        name,
        kind: 'conveyor',
        pose,
        flowPosition,
        length: 3,
        speed: 0.8,
        accumulating: true,
      };
    case 'rotaryTable':
      return {
        id,
        name,
        kind: 'rotaryTable',
        pose,
        flowPosition,
        stations: 6,
        indexTime: 1,
        dwellTime: { type: 'constant', value: 2 },
      };
    case 'combiner':
      return {
        id,
        name,
        kind: 'combiner',
        pose,
        flowPosition,
        batchSize: 4,
        processTime: { type: 'constant', value: 4 },
      };
    case 'separator':
      return {
        id,
        name,
        kind: 'separator',
        pose,
        flowPosition,
        splitCount: 2,
        processTime: { type: 'constant', value: 3 },
      };
    case 'rack':
      return {
        id,
        name,
        kind: 'rack',
        pose,
        flowPosition,
        bays: 3,
        levels: 3,
        slotsPerBay: 2,
        dwellTime: { type: 'constant', value: 30 },
      };
    case 'sink':
      return {
        id,
        name,
        kind: 'sink',
        pose,
        flowPosition,
      };
  }
}

export function createDefaultNode(
  doc: SimModelDocument,
  kind: CreatableNodeKind,
  options?: { afterNodeId?: string | null; autoConnect?: boolean },
): { doc: SimModelDocument; nodeId: string } {
  const id = nextEntityId(doc, KIND_PREFIX[kind]);
  const num = id.split('-').at(-1) ?? '1';
  const name = `${KIND_LABEL[kind]} ${num}`;

  const anchor = options?.afterNodeId
    ? doc.nodes.find((n) => n.id === options.afterNodeId)
    : undefined;

  let x = 0;
  let z = 0;
  if (anchor) {
    const offset = anchor.kind === 'conveyor' ? anchor.length + 1.4 : 2.4;
    x = Number((anchor.pose.position[0] + offset).toFixed(2));
    z = anchor.pose.position[2];
  } else if (doc.nodes.length > 0) {
    const maxX = Math.max(...doc.nodes.map((n) => n.pose.position[0]));
    x = Number((maxX + 2.4).toFixed(2));
  }

  while (doc.nodes.some((n) => Math.hypot(n.pose.position[0] - x, n.pose.position[2] - z) < 1.2)) {
    z = Number((z + 1.8).toFixed(2));
  }

  const node = buildNodeByKind(id, name, kind, x, z);
  let nextDoc: SimModelDocument = {
    ...doc,
    nodes: [...doc.nodes, node],
  };

  const shouldConnect = (options?.autoConnect ?? true) && anchor && anchor.kind !== 'sink' && kind !== 'source';
  if (shouldConnect && anchor) {
    nextDoc = connectFlowEdge(nextDoc, anchor.id, id);
  }

  return { doc: nextDoc, nodeId: id };
}

export function duplicateNode(
  doc: SimModelDocument,
  nodeId: string,
): { doc: SimModelDocument; nodeId: string } | null {
  const original = doc.nodes.find((n) => n.id === nodeId);
  if (!original) return null;

  const prefix = original.kind === 'logic' ? 'flow-node' : KIND_PREFIX[original.kind];
  const id = nextEntityId(doc, prefix);
  const clone: SimNode = structuredClone(original);
  clone.id = id;
  clone.name = `${original.name} Copy`;
  clone.pose = {
    ...original.pose,
    position: [
      original.pose.position[0],
      original.pose.position[1],
      Number((original.pose.position[2] + 1.8).toFixed(2)),
    ],
  };
  clone.flowPosition = original.flowPosition
    ? { x: original.flowPosition.x, y: original.flowPosition.y + 96 }
    : undefined;
  if (clone.kind === 'logic' && clone.branches) {
    clone.branches = [];
  }

  const next: SimModelDocument = {
    ...doc,
    nodes: [...doc.nodes, clone],
  };
  return validateModel(next).ok ? { doc: next, nodeId: id } : null;
}

export function updateNode(
  doc: SimModelDocument,
  nodeId: string,
  updater: (node: SimNode) => SimNode,
): SimModelDocument {
  let found = false;
  const nodes = doc.nodes.map((node) => {
    if (node.id !== nodeId) return node;
    found = true;
    return updater(node);
  });
  if (!found) return doc;
  const next: SimModelDocument = { ...doc, nodes };
  return validateModel(next).ok ? next : doc;
}

export function addResourcePool(
  doc: SimModelDocument,
  name?: string,
  capacity = 1,
  mobileSpec?: {
    mobile?: boolean;
    vehicleKind?: VehicleKind;
    speed?: number;
    loadTime?: number;
    unloadTime?: number;
  },
): SimModelDocument {
  const id = nextEntityId(doc, mobileSpec?.mobile ? (mobileSpec.vehicleKind ?? 'agv') : 'pool');
  const pool: ResourcePool = {
    id,
    name: name?.trim() || `Resource ${id.split('-').at(-1) ?? '1'}`,
    capacity: Math.max(1, Math.trunc(capacity)),
    ...(mobileSpec?.mobile
      ? {
          mobile: true,
          vehicleKind: mobileSpec.vehicleKind ?? 'agv',
          speed: Math.max(0.1, mobileSpec.speed ?? 2.2),
          loadTime: Math.max(0, mobileSpec.loadTime ?? 2),
          unloadTime: Math.max(0, mobileSpec.unloadTime ?? 2),
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        }
      : {}),
  };
  return { ...doc, resources: [...doc.resources, pool] };
}

export function updateResourcePool(
  doc: SimModelDocument,
  poolId: string,
  patch: Partial<Pick<ResourcePool, 'name' | 'capacity' | 'mobile' | 'vehicleKind' | 'speed' | 'loadTime' | 'unloadTime'>>,
): SimModelDocument {
  const next: SimModelDocument = {
    ...doc,
    resources: doc.resources.map((pool) => {
      if (pool.id !== poolId) return pool;
      return {
        ...pool,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.capacity !== undefined
          ? { capacity: Math.max(1, Math.trunc(patch.capacity)) }
          : {}),
        ...(patch.mobile !== undefined ? { mobile: patch.mobile } : {}),
        ...(patch.vehicleKind !== undefined ? { vehicleKind: patch.vehicleKind } : {}),
        ...(patch.speed !== undefined ? { speed: Math.max(0.1, patch.speed) } : {}),
        ...(patch.loadTime !== undefined ? { loadTime: Math.max(0, patch.loadTime) } : {}),
        ...(patch.unloadTime !== undefined ? { unloadTime: Math.max(0, patch.unloadTime) } : {}),
      };
    }),
  };
  return validateModel(next).ok ? next : doc;
}

export function removeResourcePool(doc: SimModelDocument, poolId: string): SimModelDocument {
  const resources = doc.resources.filter((pool) => pool.id !== poolId);
  if (resources.length === doc.resources.length) return doc;
  const nodes = doc.nodes.map((node) => {
    if (node.kind === 'processor' && node.requiredResource?.poolId === poolId) {
      const rest = { ...node };
      delete rest.requiredResource;
      return rest;
    }
    if (node.kind === 'logic' && node.poolId === poolId) {
      return { ...node, poolId: resources[0]?.id };
    }
    return node;
  });
  const edges = doc.edges.map((edge) => {
    if (edge.transportPoolId !== poolId) return edge;
    const rest = { ...edge };
    delete rest.transportPoolId;
    return rest;
  });
  const next: SimModelDocument = { ...doc, resources, nodes, edges };
  return validateModel(next).ok ? next : doc;
}

export function addFloorBarrier(doc: SimModelDocument): SimModelDocument {
  const existing = doc.navigation?.barriers ?? [];
  let idx = existing.length + 1;
  while (existing.some((b) => b.id === `barrier-${idx}`)) idx++;
  const barrier = {
    id: `barrier-${idx}`,
    name: `Safety Zone ${idx}`,
    x: 0,
    z: Number(((idx - 1) * 1.6).toFixed(1)),
    width: 1.5,
    depth: 1.8,
  };
  const next: SimModelDocument = {
    ...doc,
    navigation: {
      enableAStar: true,
      gridResolution: doc.navigation?.gridResolution ?? 0.5,
      barriers: [...existing, barrier],
    },
  };
  return validateModel(next).ok ? next : doc;
}

export function removeFloorBarrier(doc: SimModelDocument, barrierId: string): SimModelDocument {
  const barriers = (doc.navigation?.barriers ?? []).filter((b) => b.id !== barrierId);
  const next: SimModelDocument = {
    ...doc,
    navigation: {
      ...doc.navigation,
      barriers,
    },
  };
  return validateModel(next).ok ? next : doc;
}
