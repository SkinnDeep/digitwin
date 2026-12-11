import type { SimNode, StationState } from '@digitwin/des-core';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { FC } from 'react';
import { useStudioStore } from '../state/studioStore.js';

const STATE_DOT_COLORS: Record<StationState, string> = {
  processing: '#2f9e5b',
  idle: '#7a8794',
  blocked: '#d97706',
  starved: '#b89f48',
  down: '#c93b3b',
  setup: '#3b82f6',
};

function summarizeNode(node: SimNode): string {
  switch (node.kind) {
    case 'source':
      return node.skuMix?.length ? `${node.skuMix.length} SKUs` : 'Arrivals';
    case 'queue':
      return node.discipline === 'skuPriority'
        ? `Prio (${node.prioritySkus?.join(',') || 'SKU'}) · cap ${node.capacity}`
        : `${node.discipline} · cap ${node.capacity}`;
    case 'processor':
      if (node.processTimeExpr) return `expr${(node.servers ?? 1) > 1 ? ` · ${node.servers} srv` : ''}`;
      return (node.servers ?? 1) > 1 ? `${node.servers} servers` : node.processTime.type;
    case 'conveyor':
      return `${node.length}m @ ${node.speed}m/s`;
    case 'rotaryTable':
      return `${node.stations} pockets`;
    case 'combiner':
      return `Batch ${node.batchSize}`;
    case 'separator':
      return `Split ×${node.splitCount}`;
    case 'rack':
      return `${node.bays}×${node.levels}×${node.slotsPerBay}`;
    case 'sink':
      return 'Exit';
    case 'logic':
      switch (node.logicType) {
        case 'AssignLabels':
          return `set ${node.labelAssignments?.length ?? 0} label(s)`;
        case 'Decide':
          if (node.decideMode === 'condition' && node.conditionExpr) return `if: ${node.conditionExpr}`;
          if (node.decideMode === 'byLabel') return `by: ${node.labelName ?? 'type'}`;
          return 'weighted';
        case 'CustomCode':
          return `script (${(node.code ?? '').split('\n').filter(Boolean).length}L)`;
        case 'Delay':
          return node.delayExpr ? `delay: ${node.delayExpr}` : `delay (${node.delay?.type ?? 'constant'})`;
        case 'PushToList':
          return `→ ${node.listName ?? 'DefaultList'}`;
        case 'PullFromList':
          return `← ${node.listName ?? 'DefaultList'}`;
        case 'AcquireResource':
        case 'ReleaseResource':
          return `${node.poolId ?? 'pool'} ×${node.quantity ?? 1}`;
        default:
          return `${node.logicType} ×${node.quantity ?? 1}`;
      }
  }
}

export const ProcessFlowNode: FC<NodeProps> = ({ id, data }) => {
  const node = (data as { label: string; node?: SimNode }).node;
  const label = (data as { label: string }).label;
  const kpi = useStudioStore((state) => state.kpiSnapshot?.stations[id]);

  const badgeText = node?.kind === 'logic' ? node.logicType : (node?.kind ?? 'node');
  const hasScripts = Boolean(
    node?.triggers?.onCreation ||
      node?.triggers?.onEntry ||
      node?.triggers?.onExit ||
      node?.triggers?.onProcessFinish ||
      (node?.kind === 'processor' && node.processTimeExpr),
  );
  const sub = node ? summarizeNode(node) : '';

  return (
    <div className="flow-card">
      {node?.kind !== 'source' && (
        <Handle type="target" position={Position.Left} />
      )}
      <div className="flow-card__head">
        <span className="flow-card__badge">{badgeText}</span>
        {hasScripts && (
          <span className="flow-card__fx" title="Contains FlexScript expression/triggers">
            FX
          </span>
        )}
      </div>
      <div className="flow-card__title">{label}</div>
      {sub && <div className="flow-card__sub">{sub}</div>}
      {kpi && (
        <div className="flow-card__kpi">
          <span
            className="flow-card__dot"
            style={{ backgroundColor: STATE_DOT_COLORS[kpi.state] }}
            title={kpi.state}
          />
          <span>WIP {kpi.wipCount}</span>
          <span>Out {kpi.throughputCount}</span>
        </div>
      )}
      {node?.kind !== 'sink' && (
        <Handle type="source" position={Position.Right} />
      )}
    </div>
  );
};
