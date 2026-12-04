import React, { useEffect, useRef, useState } from 'react';
import { SimWorkerClient } from '@digitwin/des-core';
import { defaultPlcValue, type PlcValue, type TagTable } from '@digitwin/plc-bridge';
import { loadStepFileInWorker } from './cad/stepLoader.js';
import { StepImportError, type TessellatedMeshPayload } from './cad/stepValidation.js';
import { DashboardPanel } from './dashboard/DashboardPanel.js';
import { ExperimentDrawer } from './dashboard/ExperimentDrawer.js';
import { ProcessFlowCanvas } from './flow/ProcessFlowCanvas.js';
import { PlcTagDrawer } from './plc/PlcTagDrawer.js';
import { poseBufferStore } from './state/poseBufferStore.js';
import { useStudioStore } from './state/studioStore.js';
import { Viewport3D } from './three/Viewport3D.js';
import { VisionAiDrawer } from './vision/VisionAiDrawer.js';
import type { StudioWorkerInboundMessage } from './workers/sim.worker.js';

const SPEED_OPTIONS = [1, 4, 16, 64] as const;
const SHIFT_DURATION_SEC = 28_800;

export const App: React.FC = () => {
  const documentModel = useStudioStore((state) => state.document);
  const modelRevision = useStudioStore((state) => state.modelRevision);
  const playState = useStudioStore((state) => state.playState);
  const speed = useStudioStore((state) => state.speed);
  const setPlayState = useStudioStore((state) => state.setPlayState);
  const setSpeed = useStudioStore((state) => state.setSpeed);

  const [activeTab, setActiveTab] = useState<'3d' | 'flow'>('3d');
  const [railTab, setRailTab] = useState<'kpis' | 'experiment' | 'plc' | 'vision'>('kpis');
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
        case 'KPI_SNAPSHOT':
          useStudioStore.getState().applyKpiSnapshot(message.snapshot);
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

  const handleReset = () => {
    const client = clientRef.current;
    if (!client) return;
    client.send({ type: 'RESET' });
    poseBufferStore.updateFrame(0, new Float32Array(0));
    useStudioStore.getState().setPlayState('idle');
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (playState === 'running' && clientRef.current) {
      clientRef.current.send({ type: 'START', speed: nextSpeed });
    }
  };

  const handleFastForwardShift = () => {
    const worker = workerRef.current;
    if (!worker) return;
    setError(null);
    const msg: StudioWorkerInboundMessage = {
      type: 'FAST_FORWARD_SHIFT',
      model: useStudioStore.getState().document,
      durationSec: SHIFT_DURATION_SEC,
    };
    worker.postMessage(msg);
    setPlayState('paused');
  };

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

  const handleStepUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setCadNotice(`Tessellating ${file.name}…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const meshes = await loadStepFileInWorker(bytes);
      setCadMeshes(meshes);
      setCadRevision(revision => revision + 1);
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

  return (
    <div className="dt-shell">
      <header className="dt-toolbar">
        <div className="dt-brand">
          <h1 className="dt-title">DigiTwin Studio</h1>
          <span className="dt-subtitle">{documentModel.metadata.name}</span>
        </div>

        <div className="dt-controls">
          <button type="button" className="dt-btn dt-btn-primary" onClick={handleRunPause}>
            {playState === 'running' ? 'Pause' : 'Run'}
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
          <button type="button" className="dt-btn" onClick={handleFastForwardShift}>
            Run 8h Shift
          </button>
          <label className="dt-file-label">
            <span>STEP Upload</span>
            <input
              type="file"
              accept=".step,.stp"
              className="dt-sr-only"
              onChange={handleStepUpload}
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

      <main className="dt-workspace">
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
          </div>
          <div className="dt-stage-body">
            {activeTab === '3d' ? <Viewport3D poseStore={poseBufferStore} cadMeshes={cadMeshes} cadRevision={cadRevision} /> : <ProcessFlowCanvas />}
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
              aria-selected={railTab === 'experiment'}
              className="dt-tab"
              onClick={() => setRailTab('experiment')}
            >
              Experimenter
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
          ) : railTab === 'experiment' ? (
            <ExperimentDrawer />
          ) : railTab === 'vision' ? (
            <VisionAiDrawer />
          ) : null}
          <div hidden={railTab !== 'plc'}>
            <PlcTagDrawer connected={plcConnection !== null} values={tagValues}
              onApplyTagTable={(table, release) => setPlcConnection(table ? { table, release } : null)} />
          </div>
        </aside>
      </main>
    </div>
  );
};
