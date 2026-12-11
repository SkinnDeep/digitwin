import { validateModel, type SimModelDocument, type SimNode } from '@digitwin/des-core';
import { MarkerType, Position, type Edge, type Node, type XYPosition } from '@xyflow/react';

type LogicType = Extract<SimNode, { kind: 'logic' }>['logicType'];
const pixelsPerUnit = 120;

export const flowNodeSize = { width: 176, height: 74 };
export const logicLabels: Record<LogicType, string> = {
  Batch: 'Batch',
  Split: 'Split',
  AcquireResource: 'Acquire resource',
  ReleaseResource: 'Release resource',
  Decide: 'Decide',
  AssignLabels: 'Assign labels',
  Delay: 'Delay',
  CustomCode: 'Custom code',
  PushToList: 'Push to list',
  PullFromList: 'Pull from list',
};

function nodePosition(node: SimNode): XYPosition {
  return node.flowPosition ?? {
    x: node.pose.position[0] * pixelsPerUnit,
    y: node.pose.position[2] * pixelsPerUnit,
  };
}

export function modelToFlowGraph(doc: SimModelDocument): { nodes: Node[]; edges: Edge[] } {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const resourcesById = new Map(doc.resources.map((r) => [r.id, r]));

  return {
    nodes: doc.nodes.map(node => ({
      id: node.id,
      data: { label: node.name, node },
      ariaLabel: node.name,
      position: nodePosition(node),
      className: `flow-node flow-node--${node.kind}`,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      type: 'flexsim',
      ...flowNodeSize,
    })),
    edges: doc.edges.map(edge => {
      const fromNode = byId.get(edge.from);
      const parts: string[] = [];

      if (fromNode?.kind === 'logic' && fromNode.logicType === 'Decide') {
        const siblings = doc.edges.filter((e) => e.from === fromNode.id);
        const idx = siblings.findIndex((e) => e.id === edge.id);
        const mode = fromNode.decideMode ?? 'weighted';
        if (mode === 'condition') {
          parts.push(idx === 0 ? 'True' : 'False');
        } else if (mode === 'byLabel') {
          const branch = fromNode.branches?.find((b) => b.edgeId === edge.id);
          if (branch?.matchValue !== undefined) parts.push(String(branch.matchValue));
        } else if (fromNode.branches?.length) {
          const total = fromNode.branches.reduce((s, b) => s + b.weight, 0);
          const branch = fromNode.branches.find((b) => b.edgeId === edge.id);
          if (branch && total > 0) {
            parts.push(`${Math.round((branch.weight / total) * 100)}%`);
          }
        }
      }
      if (edge.entityTypes?.length) {
        parts.push(edge.entityTypes.join(', '));
      }
      if (edge.transportPoolId) {
        const poolName = resourcesById.get(edge.transportPoolId)?.name ?? edge.transportPoolId;
        parts.push(`AGV: ${poolName}`);
      }

      const label = parts.length > 0 ? parts.join(' · ') : undefined;
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        type: 'smoothstep',
        className: `flow-edge flow-edge--${edge.kind}${edge.transportPoolId ? ' flow-edge--transport' : ''}`,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        ...(label ? { label } : {}),
      };
    }),
  };
}

function nextId(doc: SimModelDocument, prefix: string): string {
  const ids = new Set([
    ...doc.nodes, ...doc.edges, ...doc.resources, ...doc.plcTags, ...doc.experiments,
  ].map(item => item.id));
  let suffix = 1;
  while (ids.has(`${prefix}-${suffix}`)) suffix++;
  return `${prefix}-${suffix}`;
}

export function connectFlowEdge(doc: SimModelDocument, from: string, to: string): SimModelDocument {
  const source = doc.nodes.find(node => node.id === from);
  const target = doc.nodes.find(node => node.id === to);
  if (!source || !target || source.kind === 'sink' || target.kind === 'source' || from === to ||
      doc.edges.some(edge => edge.from === from && edge.to === to)) return doc;

  const kind = source.kind === 'logic' ? 'logic' : 'material';
  const id = nextId(doc, 'flow-edge');
  const branches = source.kind === 'logic' && source.logicType === 'Decide' ? source.branches : undefined;
  const nodes = branches?.length
    ? doc.nodes.map(node => node.id === from
      ? { ...source, branches: [...branches, { edgeId: id, weight: 1 }] }
      : node)
    : doc.nodes;
  const next: SimModelDocument = {
    ...doc,
    nodes,
    edges: [...doc.edges, { id, from, to, kind }],
  };
  return validateModel(next).ok ? next : doc;
}

export function removeFlowNodes(doc: SimModelDocument, nodeIds: string[]): SimModelDocument {
  return removeFlowElements(doc, nodeIds, []);
}

export function removeFlowElements(doc: SimModelDocument, nodeIds: string[], edgeIds: string[]): SimModelDocument {
  const deletedNodes = new Set(nodeIds);
  const deletedEdges = new Set(edgeIds);
  const nodes = doc.nodes.filter(node => !deletedNodes.has(node.id));
  const edges = doc.edges.filter(edge =>
    !deletedEdges.has(edge.id) && !deletedNodes.has(edge.from) && !deletedNodes.has(edge.to),
  );
  if (nodes.length === doc.nodes.length && edges.length === doc.edges.length) return doc;

  const remainingEdges = new Set(edges.map(edge => edge.id));
  return {
    ...doc,
    nodes: nodes.map(node => {
      if (node.kind !== 'logic' || !node.branches) return node;
      const branches = node.branches.filter(branch => remainingEdges.has(branch.edgeId));
      return branches.length === node.branches.length ? node : { ...node, branches };
    }),
    edges,
    plcTags: doc.plcTags.filter(tag => !deletedNodes.has(tag.simTarget.nodeId)),
  };
}

export function moveFlowNodes(doc: SimModelDocument, moves: { id: string; position: XYPosition }[]): SimModelDocument {
  const positions = new Map(moves.map(move => [move.id, move.position]));
  let changed = false;
  const nodes = doc.nodes.map(node => {
    const position = positions.get(node.id);
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return node;
    const current = nodePosition(node);
    if (position.x === current.x && position.y === current.y) return node;
    changed = true;
    return { ...node, flowPosition: position };
  });
  return changed ? { ...doc, nodes } : doc;
}

export function addFlowLogicNode(
  doc: SimModelDocument,
  logicType: LogicType,
  position: XYPosition,
  poolId = doc.resources[0]?.id,
): SimModelDocument {
  const { x, y } = position;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return doc;
  const usesResource = logicType === 'AcquireResource' || logicType === 'ReleaseResource';
  if (usesResource && !doc.resources.some(pool => pool.id === poolId)) return doc;

  const extra: Partial<Extract<SimNode, { kind: 'logic' }>> = usesResource
    ? { poolId, quantity: 1 }
    : logicType === 'AssignLabels'
      ? { labelAssignments: [{ key: 'priority', expr: '1' }] }
      : logicType === 'Delay'
        ? { delay: { type: 'constant', value: 5 } }
        : logicType === 'CustomCode'
          ? { code: 'log("Token #" + item.id);' }
          : logicType === 'PushToList' || logicType === 'PullFromList'
            ? { listName: 'DefaultList' }
            : {};

  const node: SimNode = {
    id: nextId(doc, 'flow-node'),
    name: logicLabels[logicType],
    kind: 'logic',
    logicType,
    pose: { position: [x / pixelsPerUnit, 0, y / pixelsPerUnit], rotation: [0, 0, 0] },
    flowPosition: position,
    ...extra,
  };
  return { ...doc, nodes: [...doc.nodes, node] };
}

/**
 * Assigns topological left-to-right columns on `flowPosition` without mutating 3D `pose`.
 */
export function autoLayoutFlowGraph(doc: SimModelDocument): SimModelDocument {
  if (doc.nodes.length === 0) return doc;
  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of doc.nodes) {
    incomingCount.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of doc.edges) {
    if (incomingCount.has(e.to) && outgoing.has(e.from)) {
      incomingCount.set(e.to, incomingCount.get(e.to)! + 1);
      outgoing.get(e.from)!.push(e.to);
    }
  }

  const col = new Map<string, number>();
  const queue: string[] = [];
  for (const n of doc.nodes) {
    if (n.kind === 'source' || incomingCount.get(n.id) === 0) {
      col.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    col.set(doc.nodes[0]!.id, 0);
    queue.push(doc.nodes[0]!.id);
  }

  let head = 0;
  while (head < queue.length) {
    const id = queue[head++]!;
    const c = col.get(id) ?? 0;
    for (const nxt of outgoing.get(id) ?? []) {
      if (!col.has(nxt)) {
        col.set(nxt, c + 1);
        queue.push(nxt);
      }
    }
  }
  for (const n of doc.nodes) {
    if (!col.has(n.id)) col.set(n.id, 0);
  }

  const rowCounters = new Map<number, number>();
  const nodes = doc.nodes.map((node) => {
    const c = col.get(node.id) ?? 0;
    const r = rowCounters.get(c) ?? 0;
    rowCounters.set(c, r + 1);
    return {
      ...node,
      flowPosition: { x: c * 230, y: r * 115 },
    };
  });
  return { ...doc, nodes };
}
