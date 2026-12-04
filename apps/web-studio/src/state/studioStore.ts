import { validateModel, type KpiSnapshot, type SimModelDocument } from '@digitwin/des-core';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

export type PlayState = 'idle' | 'running' | 'paused';

export interface StudioState {
  document: SimModelDocument;
  selectedNodeId: string | null;
  kpiSnapshot: KpiSnapshot | null;
  playState: PlayState;
  speed: number;
  loadDocument(document: SimModelDocument): void;
  setSelectedNode(nodeId: string | null): void;
  applyKpiSnapshot(snapshot: KpiSnapshot): void;
  setPlayState(playState: PlayState): void;
  setSpeed(speed: number): void;
  exportJson(): string;
  importJson(json: string): void;
}

const emptyDocument: SimModelDocument = {
  schemaVersion: '1.0.0',
  metadata: { name: 'Untitled workcell', units: 'meters', seed: 1 },
  nodes: [],
  edges: [],
  resources: [],
  plcTags: [],
  experiments: [],
};

export const useStudioStore: UseBoundStore<StoreApi<StudioState>> = create<StudioState>((set, get) => ({
  document: emptyDocument,
  selectedNodeId: null,
  kpiSnapshot: null,
  playState: 'idle',
  speed: 1,
  loadDocument: (document) => set({
    document,
    selectedNodeId: null,
    kpiSnapshot: null,
    playState: 'idle',
  }),
  setSelectedNode: (selectedNodeId) => set({ selectedNodeId }),
  applyKpiSnapshot: (kpiSnapshot) => set({ kpiSnapshot }),
  setPlayState: (playState) => set({ playState }),
  setSpeed: (speed) => set({ speed }),
  exportJson: () => JSON.stringify(get().document, null, 2),
  importJson: (json) => {
    const result = validateModel(JSON.parse(json));
    if (!result.ok) throw new Error(result.errors.join('\n'));
    get().loadDocument(result.value);
  },
}));
