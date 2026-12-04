import { validateModel, type SimModelDocument, type SimNode } from '@digitwin/des-core';
import { MarkerType, Position, type Edge, type Node, type XYPosition } from '@xyflow/react';

type LogicType = Extract<SimNode, { kind: 'logic' }>['logicType'];
const pixelsPerUnit = 120;

export const flowNodeSize = { width: 142, height: 54 };
export const logicLabels: Record<LogicType, string> = {
  Batch: 'Batch',
  Split: 'Split',
  AcquireResource: 'Acquire resource',
  ReleaseResource: 'Release resource',
  Decide: 'Decide',
};

function nodePosition(node: SimNode): XYPosition {
  return node.flowPosition ?? {
    x: node.pose.position[0] * pixelsPerUnit,
    y: node.pose.position[2] * pixelsPerUnit,
  };
}

export function modelToFlowGraph(doc: SimModelDocument): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: doc.nodes.map(node => ({
      id: node.id,
      data: { label: node.name },
      ariaLabel: node.name,
      position: nodePosition(node),
      className: `flow-node flow-node--${node.kind}`,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      type: node.kind === 'source' ? 'input' : node.kind === 'sink' ? 'output' : 'default',
      ...flowNodeSize,
    })),
    edges: doc.edges.map(edge => ({
      id: edge.id,
      source: edge.from,
      target: edge.to,
      type: 'smoothstep',
      className: `flow-edge flow-edge--${edge.kind}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    })),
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

  const node: SimNode = {
    id: nextId(doc, 'flow-node'),
    name: logicLabels[logicType],
    kind: 'logic',
    logicType,
    pose: { position: [x / pixelsPerUnit, 0, y / pixelsPerUnit], rotation: [0, 0, 0] },
    flowPosition: position,
    ...(usesResource ? { poolId, quantity: 1 } : {}),
  };
  return { ...doc, nodes: [...doc.nodes, node] };
}
