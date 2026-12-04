import { validateModel, type KpiSnapshot, type SimModelDocument } from '@digitwin/des-core';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { createManufacturingWorkcellModel } from '../templates/manufacturingWorkcell.js';

export type PlayState = 'idle' | 'running' | 'paused';

export interface StudioState {
  document: SimModelDocument;
  documentLoadRevision: number;
  modelRevision: number;
  selectedNodeId: string | null;
  kpiSnapshot: KpiSnapshot | null;
  playState: PlayState;
  speed: number;
  loadDocument(document: SimModelDocument): void;
  editDocument(edit: (document: SimModelDocument) => SimModelDocument, kind?: 'model' | 'layout'): void;
  setSelectedNode(nodeId: string | null): void;
  applyKpiSnapshot(snapshot: KpiSnapshot): void;
  setPlayState(playState: PlayState): void;
  setSpeed(speed: number): void;
  exportJson(): string;
  importJson(json: string): void;
}

export const useStudioStore: UseBoundStore<StoreApi<StudioState>> = create<StudioState>((set, get) => ({
  document: createManufacturingWorkcellModel(),
  documentLoadRevision: 0,
  modelRevision: 0,
  selectedNodeId: null,
  kpiSnapshot: null,
  playState: 'idle',
  speed: 1,
  loadDocument: (document) => set(state => ({
    documentLoadRevision: state.documentLoadRevision + 1,
    modelRevision: state.modelRevision + 1,
    document,
    selectedNodeId: null,
    kpiSnapshot: null,
    playState: 'idle',
  })),
  editDocument: (edit, kind = 'model') => set((state) => {
    const document = edit(state.document);
    if (document === state.document) return state;
    if (kind === 'layout') return { document };

    const selectedNodeId = document.nodes.some(node => node.id === state.selectedNodeId)
      ? state.selectedNodeId : null;
    return { document, modelRevision: state.modelRevision + 1, selectedNodeId, kpiSnapshot: null, playState: 'idle' };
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
