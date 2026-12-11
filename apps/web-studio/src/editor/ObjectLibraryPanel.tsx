import React, { useState } from 'react';
import { addFlowLogicNode } from '../flow/flowSync.js';
import { useStudioStore } from '../state/studioStore.js';
import {
  addFloorBarrier,
  addResourcePool,
  createDefaultNode,
  type CreatableNodeKind,
} from './modelMutations.js';

const EQUIPMENT_ITEMS: Array<{ kind: CreatableNodeKind; label: string }> = [
  { kind: 'source', label: 'Source' },
  { kind: 'queue', label: 'Queue' },
  { kind: 'processor', label: 'Processor' },
  { kind: 'conveyor', label: 'Conveyor' },
  { kind: 'rotaryTable', label: 'Rotary Table' },
  { kind: 'combiner', label: 'Combiner' },
  { kind: 'separator', label: 'Separator' },
  { kind: 'rack', label: 'Storage Rack' },
  { kind: 'sink', label: 'Sink' },
];

const LOGIC_ITEMS = [
  'Decide',
  'Batch',
  'Split',
  'AcquireResource',
  'ReleaseResource',
  'AssignLabels',
  'Delay',
  'CustomCode',
  'PushToList',
  'PullFromList',
] as const;

export const ObjectLibraryPanel: React.FC = () => {
  const selectedNodeId = useStudioStore((state) => state.selectedNodeId);
  const resources = useStudioStore((state) => state.document.resources);
  const editDocument = useStudioStore((state) => state.editDocument);
  const setSelectedNode = useStudioStore((state) => state.setSelectedNode);
  const [autoConnect, setAutoConnect] = useState(true);

  const handleAddEquipment = (kind: CreatableNodeKind) => {
    let createdId: string | null = null;
    editDocument((doc) => {
      const res = createDefaultNode(doc, kind, {
        afterNodeId: selectedNodeId,
        autoConnect,
      });
      createdId = res.nodeId;
      return res.doc;
    });
    if (createdId) {
      setSelectedNode(createdId);
    }
  };

  const handleAddLogic = (logicType: (typeof LOGIC_ITEMS)[number]) => {
    let createdId: string | null = null;
    editDocument((doc) => {
      const next = addFlowLogicNode(
        doc,
        logicType,
        { x: doc.nodes.length * 140, y: 240 },
        resources[0]?.id,
      );
      if (next !== doc) {
        createdId = next.nodes.at(-1)?.id ?? null;
      }
      return next;
    });
    if (createdId) {
      setSelectedNode(createdId);
    }
  };

  const handleAddPool = () => {
    editDocument((doc) => addResourcePool(doc));
  };

  return (
    <aside aria-label="Object Library" className="dt-library">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Object Library</h2>
      </div>

      <label className="dt-library-check">
        <input
          type="checkbox"
          checked={autoConnect}
          onChange={(e) => setAutoConnect(e.target.checked)}
        />
        <span>Auto-connect from selected</span>
      </label>

      <div className="dt-library-group">
        <h3 className="dt-chart-title">Equipment</h3>
        <div className="dt-library-grid">
          {EQUIPMENT_ITEMS.map((item) => (
            <button
              key={item.kind}
              type="button"
              className="dt-btn dt-library-btn"
              onClick={() => handleAddEquipment(item.kind)}
            >
              + {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dt-library-group">
        <h3 className="dt-chart-title">Flow Logic</h3>
        <div className="dt-library-grid">
          {LOGIC_ITEMS.map((logicType) => {
            const needsPool = logicType === 'AcquireResource' || logicType === 'ReleaseResource';
            return (
              <button
                key={logicType}
                type="button"
                className="dt-btn dt-library-btn"
                disabled={needsPool && resources.length === 0}
                onClick={() => handleAddLogic(logicType)}
              >
                + {logicType}
              </button>
            );
          })}
        </div>
      </div>

      <div className="dt-library-group">
        <h3 className="dt-chart-title">Resources ({resources.length})</h3>
        <div className="dt-library-grid">
          <button type="button" className="dt-btn dt-library-btn" onClick={handleAddPool}>
            + Resource Pool
          </button>
          <button
            type="button"
            className="dt-btn dt-library-btn"
            onClick={() =>
              editDocument((doc) =>
                addResourcePool(doc, 'AGV Fleet', 2, {
                  mobile: true,
                  vehicleKind: 'agv',
                  speed: 2.2,
                  loadTime: 2,
                  unloadTime: 2,
                }),
              )
            }
          >
            + AGV Fleet
          </button>
          <button
            type="button"
            className="dt-btn dt-library-btn"
            onClick={() =>
              editDocument((doc) =>
                addResourcePool(doc, 'Forklift Fleet', 2, {
                  mobile: true,
                  vehicleKind: 'forklift',
                  speed: 2.8,
                  loadTime: 3,
                  unloadTime: 3,
                }),
              )
            }
          >
            + Forklift Fleet
          </button>
        </div>
      </div>

      <div className="dt-library-group">
        <h3 className="dt-chart-title">Navigation</h3>
        <button
          type="button"
          className="dt-btn dt-library-btn"
          onClick={() => editDocument((doc) => addFloorBarrier(doc))}
        >
          + Floor Barrier
        </button>
      </div>
    </aside>
  );
};
