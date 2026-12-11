import React, { useEffect, useRef, useState } from 'react';
import { SimWorkerClient } from '@digitwin/des-core';
import { defaultPlcValue, type PlcValue, type TagTable } from '@digitwin/plc-bridge';
import { loadGlbFile } from './cad/glbLoader.js';
import { loadStepFileInWorker } from './cad/stepLoader.js';
import { StepImportError, type TessellatedMeshPayload } from './cad/stepValidation.js';
import { DashboardPanel } from './dashboard/DashboardPanel.js';
import { EventTracePanel } from './dashboard/EventTracePanel.js';
import { ExperimentDrawer } from './dashboard/ExperimentDrawer.js';
import { ObjectLibraryPanel } from './editor/ObjectLibraryPanel.js';
import { PropertyInspector } from './editor/PropertyInspector.js';
import { TablesAndScriptsDrawer } from './editor/TablesAndScriptsDrawer.js';
import { ProcessFlowCanvas } from './flow/ProcessFlowCanvas.js';
import { removeFlowNodes } from './flow/flowSync.js';
import { PlcTagDrawer } from './plc/PlcTagDrawer.js';
import { poseBufferStore, transporterBufferStore } from './state/poseBufferStore.js';
import { useStudioStore } from './state/studioStore.js';
import { MODEL_TEMPLATES } from './templates/modelLibrary.js';
import { Viewport3D } from './three/Viewport3D.js';
import { VisionAiDrawer } from './vision/VisionAiDrawer.js';

const SPEED_OPTIONS = [1, 4, 16, 64, 256] as const;
const HOUR_DURATION_SEC = 3_600;
const SHIFT_DURATION_SEC = 28_800;

function formatClock(simTimeSec: number): string {
  const whole = Math.max(0, Math.floor(simTimeSec));
  const hh = Math.floor(whole / 3600);
  const mm = Math.floor((whole % 3600) / 60);
  const ss = whole % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export const App: React.FC = () => {
  const documentModel = useStudioStore((state) => state.document);
  const modelRevision = useStudioStore((state) => state.modelRevision);
  const kpiSnapshot = useStudioStore((state) => state.kpiSnapshot);
  const playState = useStudioStore((state) => state.playState);
  const speed = useStudioStore((state) => state.speed);
  const canUndo = useStudioStore((state) => state.past.length > 0);
  const canRedo = useStudioStore((state) => state.future.length > 0);
  const setPlayState = useStudioStore((state) => state.setPlayState);
  const setSpeed = useStudioStore((state) => state.setSpeed);

  const [activeTab, setActiveTab] = useState<'3d' | 'flow' | 'split'>('3d');
  const [railTab, setRailTab] = useState<
    'kpis' | 'properties' | 'experiment' | 'trace' | 'scripts' | 'plc' | 'vision'
  >('kpis');
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [templateId, setTemplateId] = useState(MODEL_TEMPLATES[0]!.id);
  const [error, setError] = useState<string | null>(null);
  const [cadNotice, setCadNotice] = useState<string | null>(null);
  const [cadMeshes, setCadMeshes] = useState<TessellatedMeshPayload[]>([]);
  const [cadRevision, setCadRevision] = useState(0);

  const workerRef = useRef<Worker | null>(null);
  const clientRef = useRef<SimWorkerClient | null>(null);
  const [plcConnection, setPlcConnection] = useState<{ table: TagTable; release?: () => Promise<void> } | null>(null);
  const [tagValues, setTagValues] = useState<Record<string, PlcValue>>({});
  const tagTableRef = useRef<TagTable | null>(null);

  useEffect(() => {
    const tagTable = plcConnection?.table ?? null;
    tagTableRef.current = tagTable;
    if (!tagTable) {
      setTagValues({});
      return;
    }
    let disposed = false;
    const scan = async () => {
      await tagTable.tickScanCycle();
      if (disposed) return;
      for (const binding of tagTable.getBindings()) {
        if (binding.direction !== 'output') continue;
        const { nodeId, property } = binding.simTarget;
        const value = tagTable.readTag(nodeId, property);
        if (value !== undefined) clientRef.current?.send({ type: 'SET_TAG', nodeId, property, value });
      }
    };
    void scan();
    const timer = window.setInterval(() => void scan(), 20);
    const monitor = window.setInterval(() => setTagValues(tagTable.getSnapshot()), 100);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.clearInterval(monitor);
      tagTableRef.current = null;
      for (const binding of tagTable.getBindings()) {
        if (binding.direction === 'output') {
          clientRef.current?.send({ type: 'SET_TAG', ...binding.simTarget, value: defaultPlcValue(binding.dataType) });
        }
      }
      void tagTable.disconnect().catch(() => undefined).then(plcConnection?.release).catch(() => undefined);
    };
  }, [plcConnection]);

  useEffect(() => {
    setError(null);
    poseBufferStore.updateFrame(0, new Float32Array(0));
    transporterBufferStore.updateFrame(0, new Float32Array(0));
    const worker = new Worker(new URL('./workers/sim.worker.ts', import.meta.url), { type: 'module' });
    const client = new SimWorkerClient(worker);
    workerRef.current = worker;
    clientRef.current = client;

    worker.onerror = (event) => {
      setError(event.message || 'The simulation worker failed to start.');
    };

    const unsubscribe = client.subscribe((message) => {
      switch (message.type) {
        case 'POSE_FRAME':
          poseBufferStore.updateFrame(message.simTime, message.buffer);
          break;
        case 'TRANSPORTER_FRAME':
          transporterBufferStore.updateFrame(message.simTime, message.buffer);
          break;
        case 'KPI_SNAPSHOT':
          useStudioStore.getState().applyKpiSnapshot(message.snapshot);
          break;
        case 'EVENT_TRACE':
          useStudioStore.getState().setEventTrace(message.entries);
          break;
        case 'TAG_OUTPUTS':
          for (const { nodeId, property, value } of message.writes) {
            tagTableRef.current?.writeTag(nodeId, property, value);
          }
          break;
        case 'ERROR':
          setError(message.message);
          useStudioStore.getState().setPlayState('paused');
          break;
      }
    });

    client.send({ type: 'LOAD_MODEL', model: useStudioStore.getState().document });

    return () => {
      unsubscribe();
      worker.terminate();
      workerRef.current = null;
      clientRef.current = null;
    };
  }, [modelRevision]);

  const handleRunPause = () => {
    const client = clientRef.current;
    if (!client) return;
    if (playState === 'running') {
      client.send({ type: 'PAUSE' });
      setPlayState('paused');
    } else {
      client.send({ type: 'START', speed });
      setPlayState('running');
    }
  };

  const handleStep = () => {
    const client = clientRef.current;
    if (!client) return;
    client.send({ type: 'STEP' });
    setPlayState('paused');
  };

  const handleReset = () => {
    const client = clientRef.current;
    if (!client) return;
    client.send({ type: 'RESET' });
    poseBufferStore.updateFrame(0, new Float32Array(0));
    transporterBufferStore.updateFrame(0, new Float32Array(0));
    useStudioStore.getState().resetKpi();
    useStudioStore.getState().setPlayState('idle');
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (playState === 'running' && clientRef.current) {
      clientRef.current.send({ type: 'START', speed: nextSpeed });
    }
  };

  const handleFastForwardHour = () => {
    const client = clientRef.current;
    if (!client) return;
    setError(null);
    client.send({ type: 'FAST_FORWARD', durationSec: HOUR_DURATION_SEC });
    setPlayState('paused');
  };

  const handleFastForwardShift = () => {
    const client = clientRef.current;
    if (!client) return;
    setError(null);
    client.send({ type: 'FAST_FORWARD', durationSec: SHIFT_DURATION_SEC });
    setPlayState('paused');
  };

  const handleTemplateChange = (nextTemplateId: string) => {
    const found = MODEL_TEMPLATES.find((t) => t.id === nextTemplateId);
    if (!found) return;
    setTemplateId(found.id);
    setPlcConnection(null);
    setCadMeshes([]);
    setCadNotice(null);
    setError(null);
    useStudioStore.getState().loadDocument(found.create());
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) useStudioStore.getState().redo();
        else useStudioStore.getState().undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        useStudioStore.getState().redo();
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        const client = clientRef.current;
        if (!client) return;
        const state = useStudioStore.getState();
        if (state.playState === 'running') {
          client.send({ type: 'PAUSE' });
          state.setPlayState('paused');
        } else {
          client.send({ type: 'START', speed: state.speed });
          state.setPlayState('running');
        }
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && activeTab === '3d') {
        const selectedId = useStudioStore.getState().selectedNodeId;
        if (selectedId) {
          event.preventDefault();
          useStudioStore.getState().editDocument((doc) => removeFlowNodes(doc, [selectedId]));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const handleExportJson = () => {
    const json = JSON.stringify(documentModel, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = 'workcell.digitwin.json';
    anchor.style.display = 'none';
    window.document.body.appendChild(anchor);
    anchor.click();
    window.document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      useStudioStore.getState().importJson(await file.text());
      setPlcConnection(null);
      setCadMeshes([]);
      setCadNotice(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCadUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    const isGlb = /\.(glb|gltf)$/i.test(file.name);
    setCadNotice(isGlb ? `Parsing ${file.name}…` : `Tessellating ${file.name}…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const meshes = isGlb ? await loadGlbFile(bytes) : await loadStepFileInWorker(bytes);
      setCadMeshes(meshes);
      setCadRevision((revision) => revision + 1);
      setActiveTab('3d');
      setCadNotice(`Loaded ${meshes.length} validated mesh(es) from ${file.name}.`);
    } catch (err) {
      setCadNotice(null);
      if (err instanceof StepImportError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const simTime = kpiSnapshot?.simTime ?? 0;
  const partsPerHour =
    simTime > 0 && kpiSnapshot ? (kpiSnapshot.totalThroughput / simTime) * 3600 : 0;

  return (
    <div className="dt-shell">
      <header className="dt-toolbar">
        <div className="dt-brand">
          <h1 className="dt-title">DigiTwin Studio</h1>
          <span className="dt-subtitle">{documentModel.metadata.name}</span>
          <span className="dt-badge" aria-label="Simulation Clock">
            {formatClock(simTime)} · {partsPerHour.toFixed(1)} parts/hr
          </span>
          <label className="dt-sr-only" htmlFor="dt-template-select">
            Template Model
          </label>
          <select
            id="dt-template-select"
            className="dt-select"
            aria-label="Template Model"
            value={templateId}
            onChange={(e) => handleTemplateChange(e.target.value)}
          >
            {MODEL_TEMPLATES.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
        </div>

        <div className="dt-controls">
          <button type="button" className="dt-btn" onClick={() => setLibraryOpen((open) => !open)}>
            {libraryOpen ? 'Hide Library' : 'Library'}
          </button>
          <button
            type="button"
            className="dt-btn"
            disabled={!canUndo}
            onClick={() => useStudioStore.getState().undo()}
          >
            Undo
          </button>
          <button
            type="button"
            className="dt-btn"
            disabled={!canRedo}
            onClick={() => useStudioStore.getState().redo()}
          >
            Redo
          </button>
          <button type="button" className="dt-btn dt-btn-primary" onClick={handleRunPause}>
            {playState === 'running' ? 'Pause' : 'Run'}
          </button>
          <button type="button" className="dt-btn" onClick={handleStep}>
            Step
          </button>
          <button type="button" className="dt-btn" onClick={handleReset}>
            Reset
          </button>
          <label className="dt-sr-only" htmlFor="dt-speed-select">
            Simulation Speed
          </label>
          <select
            id="dt-speed-select"
            className="dt-select"
            aria-label="Simulation Speed"
            value={speed}
            onChange={(e) => handleSpeedChange(Number(e.target.value))}
          >
            {SPEED_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}x
              </option>
            ))}
          </select>
          <button type="button" className="dt-btn" onClick={handleFastForwardHour}>
            +1h
          </button>
          <button type="button" className="dt-btn" onClick={handleFastForwardShift}>
            Run 8h Shift
          </button>
          <label className="dt-file-label">
            <span>STEP / GLB Upload</span>
            <input
              type="file"
              accept=".step,.stp,.glb,.gltf"
              className="dt-sr-only"
              onChange={handleCadUpload}
            />
          </label>
          <button type="button" className="dt-btn" onClick={handleExportJson}>
            Export JSON
          </button>
          <label className="dt-file-label">
            <span>Import JSON</span>
            <input type="file" accept=".json" className="dt-sr-only" onChange={handleImportJson} />
          </label>
        </div>
      </header>

      {error && (
        <div role="alert" className="dt-banner dt-banner-error">
          {error}
        </div>
      )}
      {cadNotice && !error && (
        <div role="status" className="dt-banner dt-banner-info">
          {cadNotice}
        </div>
      )}

      <main className={`dt-workspace${libraryOpen ? ' has-library' : ''}`}>
        {libraryOpen && <ObjectLibraryPanel />}

        <section className="dt-stage" aria-label="Simulation Workspace">
          <div className="dt-tabs" role="tablist" aria-label="Workspace View">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === '3d'}
              className="dt-tab"
              onClick={() => setActiveTab('3d')}
            >
              3D Workcell
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'flow'}
              className="dt-tab"
              onClick={() => setActiveTab('flow')}
            >
              2D Process Flow
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'split'}
              className="dt-tab"
              onClick={() => setActiveTab('split')}
            >
              Split 3D + 2D
            </button>
          </div>
          <div className={activeTab === 'split' ? 'dt-stage-body dt-split-stage' : 'dt-stage-body'}>
            <div className="dt-split-pane" hidden={activeTab === 'flow'}>
              <Viewport3D
                poseStore={poseBufferStore}
                transporterStore={transporterBufferStore}
                cadMeshes={cadMeshes}
                cadRevision={cadRevision}
              />
            </div>
            {activeTab !== '3d' && (
              <div className="dt-split-pane">
                <ProcessFlowCanvas />
              </div>
            )}
          </div>
        </section>

        <aside className="dt-rail" aria-label="Analytics and Experiments">
          <div className="dt-tabs" role="tablist" aria-label="Analytics View">
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'kpis'}
              className="dt-tab"
              onClick={() => setRailTab('kpis')}
            >
              Dashboards
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'properties'}
              className="dt-tab"
              onClick={() => setRailTab('properties')}
            >
              Properties
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'experiment'}
              className="dt-tab"
              onClick={() => setRailTab('experiment')}
            >
              Experimenter
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'trace'}
              className="dt-tab"
              onClick={() => setRailTab('trace')}
            >
              Trace
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'scripts'}
              className="dt-tab"
              onClick={() => setRailTab('scripts')}
            >
              Scripts &amp; Tables
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'plc'}
              className="dt-tab"
              onClick={() => setRailTab('plc')}
            >
              PLC / I/O
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'vision'}
              className="dt-tab"
              onClick={() => setRailTab('vision')}
            >
              Vision AI
            </button>
          </div>
          {railTab === 'kpis' ? (
            <DashboardPanel />
          ) : railTab === 'properties' ? (
            <PropertyInspector />
          ) : railTab === 'experiment' ? (
            <ExperimentDrawer />
          ) : railTab === 'trace' ? (
            <EventTracePanel />
          ) : railTab === 'scripts' ? (
            <TablesAndScriptsDrawer />
          ) : railTab === 'vision' ? (
            <VisionAiDrawer />
          ) : null}
          <div hidden={railTab !== 'plc'}>
            <PlcTagDrawer
              connected={plcConnection !== null}
              values={tagValues}
              onApplyTagTable={(table, release) => setPlcConnection(table ? { table, release } : null)}
            />
          </div>
        </aside>
      </main>
    </div>
  );
};
