import { validateModel, type SimNode } from '@digitwin/des-core';
import { describe, expect, it } from 'vitest';
import {
  addFlowLogicNode,
  autoLayoutFlowGraph,
  connectFlowEdge,
  modelToFlowGraph,
  moveFlowNodes,
  removeFlowNodes,
} from '../src/flow/flowSync.js';
import { useStudioStore } from '../src/state/studioStore.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

describe('flowSync bidirectional model mapping', () => {
  it('projects legacy poses and persists canvas movement independently of the 3D pose', () => {
    const doc = createManufacturingWorkcellModel();
    const source = { ...doc.nodes[0]!, flowPosition: undefined };
    const legacy = { ...doc, nodes: [source, ...doc.nodes.slice(1)] };
    expect(modelToFlowGraph(legacy).nodes[0]?.position).toEqual({ x: -936, y: 0 });

    const moved = moveFlowNodes(legacy, [{ id: 'src-1', position: { x: 24, y: 72 } }]);
    expect(modelToFlowGraph(moved).nodes[0]?.position).toEqual({ x: 24, y: 72 });
    expect(moved.nodes[0]?.pose).toEqual(source.pose);
    expect(validateModel(JSON.parse(JSON.stringify(moved))).ok).toBe(true);
  });

  it('rejects an invalid explicit flow position in an imported document', () => {
    const doc = createManufacturingWorkcellModel();
    const malformed = { ...doc, nodes: [{ ...doc.nodes[0], flowPosition: { x: 0, y: 'missing' } }, ...doc.nodes.slice(1)] };
    expect(validateModel(malformed).ok).toBe(false);
  });

  it('adds valid connections and ignores missing endpoints and duplicate links', () => {
    const doc = createManufacturingWorkcellModel();
    const graph = modelToFlowGraph(doc);
    expect(graph.nodes).toHaveLength(doc.nodes.length);
    expect(graph.edges).toHaveLength(doc.edges.length);

    const added = connectFlowEdge(doc, 'src-1', 'sink-1');
    expect(added.edges).toHaveLength(doc.edges.length + 1);
    expect(added.edges.at(-1)).toMatchObject({ from: 'src-1', to: 'sink-1', kind: 'material' });
    expect(connectFlowEdge(added, 'src-1', 'sink-1')).toBe(added);
    expect(connectFlowEdge(doc, 'src-1', 'missing')).toBe(doc);
  });

  it('removes incident edges, PLC tags, and references from surviving decision branches', () => {
    const doc = createManufacturingWorkcellModel();
    const decide: SimNode = {
      id: 'decide', name: 'Route', kind: 'logic', logicType: 'Decide', pose: doc.nodes[0]!.pose,
      branches: [{ edgeId: 'to-conveyor', weight: 1 }],
    };
    const withDecision = {
      ...doc,
      nodes: [...doc.nodes, decide],
      edges: [...doc.edges, { id: 'to-conveyor', from: 'decide', to: 'conv-infeed', kind: 'logic' as const }],
    };

    const removed = removeFlowNodes(withDecision, ['conv-infeed']);
    expect(removed.edges.some((edge) => edge.from === 'conv-infeed' || edge.to === 'conv-infeed')).toBe(false);
    expect(removed.plcTags.some((tag) => tag.simTarget.nodeId === 'conv-infeed')).toBe(false);
    expect(removed.nodes.at(-1)).toMatchObject({ branches: [] });
    expect(validateModel(removed).ok).toBe(true);

    const connected = connectFlowEdge(withDecision, 'decide', 'sink-1');
    expect(connected.nodes.at(-1)).toMatchObject({
      branches: [
        { edgeId: 'to-conveyor', weight: 1 },
        { edgeId: connected.edges.at(-1)?.id, weight: 1 },
      ],
    });
  });

  it('uses the same units for added node poses and blocks instantaneous cycles', () => {
    const original = createManufacturingWorkcellModel();
    const withBatch = addFlowLogicNode(original, 'Batch', { x: 240, y: 360 });
    const withSplit = addFlowLogicNode(withBatch, 'Split', { x: 720, y: 360 });
    const batch = withBatch.nodes.at(-1)!;
    const split = withSplit.nodes.at(-1)!;
    expect(batch.pose.position).toEqual([2, 0, 3]);
    const connected = connectFlowEdge(withSplit, batch.id, split.id);
    expect(connected.edges.at(-1)?.kind).toBe('logic');
    expect(connectFlowEdge(connected, split.id, batch.id)).toBe(connected);
  });

  it('preserves simulation state on canvas movement and clears stale selection on deletion', () => {
    const doc = createManufacturingWorkcellModel();
    const store = useStudioStore.getState();
    store.loadDocument(doc);
    store.setSelectedNode('src-1');
    store.setPlayState('running');
    const { modelRevision } = useStudioStore.getState();
    try {
      store.editDocument((current) => moveFlowNodes(current, [{ id: 'src-1', position: { x: 99, y: 6 } }]), 'layout');
      expect(useStudioStore.getState()).toMatchObject({ modelRevision, playState: 'running', selectedNodeId: 'src-1' });

      store.editDocument((current) => removeFlowNodes(current, ['src-1']));
      expect(useStudioStore.getState()).toMatchObject({ modelRevision: modelRevision + 1, playState: 'idle', selectedNodeId: null });
    } finally {
      store.loadDocument(doc);
    }
  });

  it('maps new Process Flow activities, edge labels, and autoLayoutFlowGraph without altering 3D pose', () => {
    const doc = createManufacturingWorkcellModel();
    const withLabels = addFlowLogicNode(doc, 'AssignLabels', { x: 0, y: 0 });
    const withDelay = addFlowLogicNode(withLabels, 'Delay', { x: 120, y: 0 });
    const withCode = addFlowLogicNode(withDelay, 'CustomCode', { x: 240, y: 0 });
    const withDecide = addFlowLogicNode(withCode, 'Decide', { x: 360, y: 0 });
    const decideId = withDecide.nodes.at(-1)!.id;
    const edited = {
      ...withDecide,
      nodes: withDecide.nodes.map((n) =>
        n.id === decideId
          ? { ...n, decideMode: 'condition' as const, conditionExpr: 'item.priority == 1' }
          : n,
      ),
    };
    const linked = connectFlowEdge(
      connectFlowEdge(edited, decideId, 'sink-1'),
      decideId,
      'proc-inspect',
    );
    const graph = modelToFlowGraph(linked);
    const decideEdges = graph.edges.filter((e) => e.source === decideId);
    expect(decideEdges.map((e) => e.label)).toEqual(['True', 'False']);

    const laidOut = autoLayoutFlowGraph(linked);
    expect(laidOut.nodes[0]?.pose).toEqual(linked.nodes[0]?.pose);
    expect(new Set(laidOut.nodes.map((n) => `${n.flowPosition?.x},${n.flowPosition?.y}`)).size).toBe(
      laidOut.nodes.length,
    );
  });
});
