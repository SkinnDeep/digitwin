import {
  Background, Controls, MiniMap, ReactFlow, type Edge, type Node, type OnConnect, type OnDelete,
  type OnEdgesChange, type OnNodesChange, type ReactFlowInstance, type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo, useRef, useState, type FC } from 'react';
import { useStudioStore } from '../state/studioStore.js';
import {
  addFlowLogicNode, autoLayoutFlowGraph, connectFlowEdge, flowNodeSize, logicLabels,
  modelToFlowGraph, moveFlowNodes, removeFlowElements, removeFlowNodes,
} from './flowSync.js';
import { ProcessFlowNode } from './ProcessFlowNode.js';
import './processFlow.css';

const palette = [
  'Batch',
  'Split',
  'AcquireResource',
  'ReleaseResource',
  'Decide',
  'AssignLabels',
  'Delay',
  'CustomCode',
  'PushToList',
  'PullFromList',
] as const;
const NODE_TYPES = { flexsim: ProcessFlowNode };
const fitOptions = { padding: '24px', maxZoom: 1 } as const;

export const ProcessFlowCanvas: FC = () => {
  const loadRevision = useStudioStore(state => state.documentLoadRevision);
  return <ProcessFlowEditor key={loadRevision} />;
};

function ProcessFlowEditor() {
  const document = useStudioStore(state => state.document);
  const selectedNodeId = useStudioStore(state => state.selectedNodeId);
  const editDocument = useStudioStore(state => state.editDocument);
  const setSelectedNode = useStudioStore(state => state.setSelectedNode);
  const canvasRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance>(null);
  const [dragPositions, setDragPositions] = useState(new Map<string, XYPosition>());
  const [edgeSelection, setEdgeSelection] = useState<string>();
  const [poolSelection, setPoolSelection] = useState<string>();
  const [connectionError, setConnectionError] = useState(false);

  const graph = useMemo(() => modelToFlowGraph(document), [document]);
  const selectedEdgeId = !selectedNodeId && graph.edges.some(edge => edge.id === edgeSelection)
    ? edgeSelection : undefined;
  const poolId = document.resources.find(resource => resource.id === poolSelection)?.id ?? document.resources[0]?.id;

  const nodes = useMemo<Node[]>(() => graph.nodes.map(node => ({
    ...node,
    position: dragPositions.get(node.id) ?? node.position,
    dragging: dragPositions.has(node.id),
    selected: node.id === selectedNodeId,
  })), [graph.nodes, dragPositions, selectedNodeId]);
  const edges = useMemo<Edge[]>(() => graph.edges.map(edge => ({
    ...edge, selected: edge.id === selectedEdgeId,
  })), [graph.edges, selectedEdgeId]);

  const handleNodesChange: OnNodesChange = (changes) => {
    const positions = changes.getByType('position');
    if (positions.length) {
      const moves = positions.flatMap(({ id, position, dragging }) => !dragging && position ? [{ id, position }] : []);
      setDragPositions(previous => {
        const next = new Map(previous);
        for (const { id, position, dragging } of positions) {
          if (position && dragging) next.set(id, position);
          else next.delete(id);
        }
        return next;
      });
      if (moves.length) editDocument(doc => moveFlowNodes(doc, moves), 'layout');
    }
    const selections = changes.getByType('select');
    const selection = selections.find(change => change.selected);
    if (selection) {
      setEdgeSelection(undefined);
      setSelectedNode(selection.id);
    } else if (selections.some(change => change.id === selectedNodeId)) {
      setSelectedNode(null);
    }
  };

  const handleEdgesChange: OnEdgesChange = (changes) => {
    const selections = changes.getByType('select');
    const selection = selections.find(change => change.selected);
    if (selection) {
      setSelectedNode(null);
      setEdgeSelection(selection.id);
    } else if (selections.some(change => change.id === edgeSelection)) {
      setEdgeSelection(undefined);
    }
  };

  const connect: OnConnect = ({ source, target }) => {
    editDocument(doc => connectFlowEdge(doc, source, target));
    setConnectionError(useStudioStore.getState().document === document);
  };

  const remove: OnDelete = ({ nodes: removedNodes, edges: removedEdges }) => {
    editDocument(doc => removeFlowElements(doc, removedNodes.map(node => node.id), removedEdges.map(edge => edge.id)));
    setConnectionError(false);
  };

  function removeSelection() {
    if (selectedNodeId) {
      editDocument(doc => removeFlowNodes(doc, [selectedNodeId]));
    } else if (selectedEdgeId) {
      editDocument(doc => removeFlowElements(doc, [], [selectedEdgeId]));
    }
    setEdgeSelection(undefined);
    setConnectionError(false);
  }

  function addNode(logicType: (typeof palette)[number]) {
    const viewport = canvasRef.current?.getBoundingClientRect();
    const flow = flowRef.current;
    const center = viewport && flow
      ? flow.screenToFlowPosition({ x: viewport.left + viewport.width / 2, y: viewport.top + viewport.height / 2 })
      : { x: 0, y: 0 };
    const { width, height } = flowNodeSize;
    const position = { x: center.x - width / 2, y: center.y - height / 2 };
    while (nodes.some(node => Math.abs(node.position.x - position.x) < width + 20
      && Math.abs(node.position.y - position.y) < height + 20)) {
      position.y += height + 20;
    }

    editDocument(doc => addFlowLogicNode(doc, logicType, position, poolId));
    const current = useStudioStore.getState().document;
    if (current === document) return;
    setSelectedNode(current.nodes.at(-1)!.id);
    setEdgeSelection(undefined);
    setConnectionError(false);
    void flow?.setCenter(position.x + width / 2, position.y + height / 2, { zoom: flow.getZoom() });
  }

  return (
    <section className="process-flow" aria-label="Process flow editor">
      <header className="process-flow__toolbar">
        <h2>Process flow</h2>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          <button
            type="button"
            onClick={() => editDocument((doc) => autoLayoutFlowGraph(doc), 'layout')}
          >
            Auto-Layout
          </button>
          <button type="button" disabled={!selectedNodeId && !selectedEdgeId} onClick={removeSelection}>
            Delete selected
          </button>
        </div>
      </header>
      <div className="process-flow__palette" role="group" aria-label="Add logic node">
        {palette.map(logicType => {
          const usesResource = logicType === 'AcquireResource' || logicType === 'ReleaseResource';
          return <button type="button" key={logicType} disabled={usesResource && !poolId}
            onClick={() => addNode(logicType)}>{logicLabels[logicType]}</button>;
        })}
        {document.resources.length > 0 && (
          <label className="process-flow__resource">
            Resource pool
            <select value={poolId} onChange={event => setPoolSelection(event.currentTarget.value)}>
              {document.resources.map(pool => <option key={pool.id} value={pool.id}>{pool.name}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="process-flow__canvas" ref={canvasRef}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onInit={flow => { flowRef.current = flow; }}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={connect}
          onDelete={remove}
          onPaneClick={() => setConnectionError(false)}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          edgesReconnectable={false}
          deleteKeyCode={['Backspace', 'Delete']}
          fitView
          fitViewOptions={fitOptions}
          minZoom={0.1}
          maxZoom={2}
          className="process-flow__graph"
        >
          <Background gap={20} color="#cbd5e1" />
          <MiniMap zoomable pannable />
          <Controls showInteractive={false} fitViewOptions={fitOptions} />
        </ReactFlow>
        {nodes.length === 0 && <p className="process-flow__empty">Add a logic node to start a process flow.</p>}
        {connectionError && <p className="process-flow__error" role="alert">This connection is invalid or already exists.</p>}
      </div>
    </section>
  );
}
