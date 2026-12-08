import { validateModel, type EventTraceEntry, type KpiSnapshot, type SimModelDocument } from '@digitwin/des-core';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { createManufacturingWorkcellModel } from '../templates/manufacturingWorkcell.js';

export type PlayState = 'idle' | 'running' | 'paused';

export interface FloorOverlay {
  url: string;
  widthMeters: number;
  heightMeters: number;
  visible: boolean;
}

export interface KpiHistoryPoint {
  simTime: number;
  throughput: number;
  wip: number;
  oee: number;
  meanLeadTime: number;
}

const MAX_HISTORY = 240;
const MAX_UNDO = 40;

export interface StudioState {
  document: SimModelDocument;
  documentLoadRevision: number;
  modelRevision: number;
  selectedNodeId: string | null;
  kpiSnapshot: KpiSnapshot | null;
  kpiHistory: KpiHistoryPoint[];
  eventTrace: EventTraceEntry[];
  past: SimModelDocument[];
  future: SimModelDocument[];
  playState: PlayState;
  speed: number;
  floorOverlay: FloorOverlay | null;
  loadDocument(document: SimModelDocument): void;
  editDocument(edit: (document: SimModelDocument) => SimModelDocument, kind?: 'model' | 'layout'): void;
  undo(): void;
  redo(): void;
  setSelectedNode(nodeId: string | null): void;
  applyKpiSnapshot(snapshot: KpiSnapshot): void;
  setEventTrace(entries: EventTraceEntry[]): void;
  resetKpi(): void;
  setPlayState(playState: PlayState): void;
  setSpeed(speed: number): void;
  setFloorOverlay(overlay: FloorOverlay | null): void;
  toggleFloorOverlay(): void;
  exportJson(): string;
  importJson(json: string): void;
}

function appendHistory(history: KpiHistoryPoint[], snapshot: KpiSnapshot): KpiHistoryPoint[] {
  const point: KpiHistoryPoint = {
    simTime: Number(snapshot.simTime.toFixed(2)),
    throughput: snapshot.totalThroughput,
    wip: snapshot.totalWip,
    oee: Number((snapshot.oee * 100).toFixed(2)),
    meanLeadTime: Number(snapshot.meanLeadTime.toFixed(2)),
  };
  const last = history.at(-1);
  if (last && point.simTime <= last.simTime) {
    return history;
  }
  const next = [...history, point];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

export const useStudioStore: UseBoundStore<StoreApi<StudioState>> = create<StudioState>((set, get) => ({
  document: createManufacturingWorkcellModel(),
  documentLoadRevision: 0,
  modelRevision: 0,
  selectedNodeId: null,
  kpiSnapshot: null,
  kpiHistory: [],
  eventTrace: [],
  past: [],
  future: [],
  playState: 'idle',
  speed: 1,
  floorOverlay: null,
  loadDocument: (document) => set((state) => ({
    documentLoadRevision: state.documentLoadRevision + 1,
    modelRevision: state.modelRevision + 1,
    document,
    selectedNodeId: null,
    kpiSnapshot: null,
    kpiHistory: [],
    eventTrace: [],
    past: [],
    future: [],
    playState: 'idle',
    floorOverlay: null,
  })),
  editDocument: (edit, kind = 'model') => set((state) => {
    const document = edit(state.document);
    if (document === state.document) return state;
    const past = [...state.past, state.document];
    const cappedPast = past.length > MAX_UNDO ? past.slice(past.length - MAX_UNDO) : past;
    if (kind === 'layout') return { document, past: cappedPast, future: [] };

    const selectedNodeId = document.nodes.some((node) => node.id === state.selectedNodeId)
      ? state.selectedNodeId
      : null;
    return {
      document,
      modelRevision: state.modelRevision + 1,
      selectedNodeId,
      kpiSnapshot: null,
      kpiHistory: [],
      eventTrace: [],
      past: cappedPast,
      future: [],
      playState: 'idle',
    };
  }),
  undo: () => set((state) => {
    if (state.past.length === 0) return state;
    const previous = state.past[state.past.length - 1]!;
    const past = state.past.slice(0, -1);
    const future = [state.document, ...state.future].slice(0, MAX_UNDO);
    const selectedNodeId = previous.nodes.some((node) => node.id === state.selectedNodeId)
      ? state.selectedNodeId
      : null;
    return {
      document: previous,
      modelRevision: state.modelRevision + 1,
      selectedNodeId,
      kpiSnapshot: null,
      kpiHistory: [],
      eventTrace: [],
      past,
      future,
      playState: 'idle',
    };
  }),
  redo: () => set((state) => {
    if (state.future.length === 0) return state;
    const next = state.future[0]!;
    const future = state.future.slice(1);
    const past = [...state.past, state.document].slice(-MAX_UNDO);
    const selectedNodeId = next.nodes.some((node) => node.id === state.selectedNodeId)
      ? state.selectedNodeId
      : null;
    return {
      document: next,
      modelRevision: state.modelRevision + 1,
      selectedNodeId,
      kpiSnapshot: null,
      kpiHistory: [],
      eventTrace: [],
      past,
      future,
      playState: 'idle',
    };
  }),
  setSelectedNode: (selectedNodeId) => set({ selectedNodeId }),
  applyKpiSnapshot: (kpiSnapshot) => set((state) => ({
    kpiSnapshot,
    kpiHistory: appendHistory(state.kpiHistory, kpiSnapshot),
  })),
  setEventTrace: (eventTrace) => set({ eventTrace }),
  resetKpi: () => set({ kpiSnapshot: null, kpiHistory: [], eventTrace: [] }),
  setPlayState: (playState) => set({ playState }),
  setSpeed: (speed) => set({ speed }),
  setFloorOverlay: (floorOverlay) => set({ floorOverlay }),
  toggleFloorOverlay: () => set((state) => (
    state.floorOverlay
      ? { floorOverlay: { ...state.floorOverlay, visible: !state.floorOverlay.visible } }
      : state
  )),
  exportJson: () => JSON.stringify(get().document, null, 2),
  importJson: (json) => {
    const result = validateModel(JSON.parse(json));
    if (!result.ok) throw new Error(result.errors.join('\n'));
    get().loadDocument(result.value);
  },
}));
