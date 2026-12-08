import React, { useMemo, useState } from 'react';
import {
  ApiKeyStore,
  DEFAULT_GEMINI_MODEL,
  extractLayoutFromImage,
  extractTimeStudyFromVideo,
  GEMINI_MODEL_PRESETS,
  GEMINI_MODEL_STORAGE_KEY,
  GeminiVisionClient,
  type ExtractedLayout,
  type TimeStudyInterval,
} from '@digitwin/vision-ai';
import { useStudioStore } from '../state/studioStore.js';
import { ScaleCalibrationCanvas } from './ScaleCalibrationCanvas.js';
import { TimeStudyScrubber } from './TimeStudyScrubber.js';

export const VisionAiDrawer: React.FC = () => {
  const nodes = useStudioStore((state) => state.document.nodes);
  const selectedNodeId = useStudioStore((state) => state.selectedNodeId);

  const keyStore = useMemo(() => new ApiKeyStore(), []);
  const [apiKeyInput, setApiKeyInput] = useState(() => keyStore.getKey() ?? '');
  const [keyStatus, setKeyStatus] = useState(() => (keyStore.getKey() ? 'Key saved locally' : 'No key saved'));
  const [modelInput, setModelInput] = useState(() => {
    try {
      const saved = window.localStorage.getItem(GEMINI_MODEL_STORAGE_KEY)?.trim();
      return saved && saved !== 'gemini-2.5-flash' ? saved : DEFAULT_GEMINI_MODEL;
    } catch {
      return DEFAULT_GEMINI_MODEL;
    }
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [floorplan, setFloorplan] = useState<{
    url: string;
    width: number;
    height: number;
    layout: ExtractedLayout;
  } | null>(null);

  const [intervals, setIntervals] = useState<TimeStudyInterval[] | null>(null);
  const [targetNodeId, setTargetNodeId] = useState<string>(
    () =>
      selectedNodeId ??
      nodes.find((n) => n.kind === 'processor' || n.kind === 'rotaryTable' || n.kind === 'source')?.id ??
      'proc-inspect',
  );

  const handleSaveKey = (event: React.FormEvent) => {
    event.preventDefault();
    if (!apiKeyInput.trim()) {
      keyStore.clearKey();
      setKeyStatus('Key cleared');
    } else {
      keyStore.setKey(apiKeyInput);
      setKeyStatus('Key saved locally');
    }
  };

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const url = URL.createObjectURL(file);
      const dims = await new Promise<{ width: number; height: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth || 1600, height: img.naturalHeight || 900 });
        img.onerror = () => resolve({ width: 1600, height: 900 });
        img.src = url;
      });
      const client = new GeminiVisionClient(keyStore, undefined, modelInput);
      const layout = await extractLayoutFromImage(bytes, file.type || 'image/png', client);
      setFloorplan({ url, width: dims.width, height: dims.height, layout });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVideoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const client = new GeminiVisionClient(keyStore, undefined, modelInput);
      const extracted = await extractTimeStudyFromVideo(bytes, file.type || 'video/mp4', client);
      setIntervals(extracted);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const bindableNodes = nodes.filter(
    (n) => n.kind === 'processor' || n.kind === 'rotaryTable' || n.kind === 'source',
  );

  return (
    <section aria-label="Vision AI Importer" className="dt-panel dt-vision-drawer">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Vision AI (BYOK)</h2>
        <span className="dt-kpi-sub">{keyStatus}</span>
      </div>

      <form className="dt-exp-form" onSubmit={handleSaveKey}>
        <label className="dt-field" style={{ gridColumn: '1 / -1' }}>
          <span>Gemini API Key (stored only in browser localStorage)</span>
          <input
            type="password"
            placeholder="AIza..."
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
          />
        </label>
        <label className="dt-field" style={{ gridColumn: '1 / -1' }}>
          <span>Gemini Model</span>
          <input
            list="dt-gemini-models"
            aria-label="Gemini Model"
            value={modelInput}
            onChange={(e) => {
              const next = e.target.value;
              setModelInput(next);
              try {
                window.localStorage.setItem(GEMINI_MODEL_STORAGE_KEY, next.trim() || DEFAULT_GEMINI_MODEL);
              } catch {
                // ignore storage errors
              }
            }}
          />
          <datalist id="dt-gemini-models">
            {GEMINI_MODEL_PRESETS.map((preset) => (
              <option key={preset} value={preset} />
            ))}
          </datalist>
        </label>
        <button type="submit" className="dt-btn dt-btn-primary">
          Save Key Locally
        </button>
      </form>

      <div className="dt-controls" style={{ marginBottom: 8 }}>
        <label className="dt-file-label">
          <span>{busy ? 'Analyzing…' : 'Floorplan Photo'}</span>
          <input type="file" accept="image/*" className="dt-sr-only" onChange={handleImageUpload} disabled={busy} />
        </label>
        <label className="dt-file-label">
          <span>{busy ? 'Analyzing…' : 'Cycle Video'}</span>
          <input type="file" accept="video/*" className="dt-sr-only" onChange={handleVideoUpload} disabled={busy} />
        </label>
      </div>

      {error && (
        <p role="alert" className="dt-error-copy">
          {error}
        </p>
      )}

      {floorplan && (
        <ScaleCalibrationCanvas
          imageUrl={floorplan.url}
          imageWidth={floorplan.width}
          imageHeight={floorplan.height}
          layout={floorplan.layout}
        />
      )}

      {intervals && (
        <>
          <label className="dt-field" style={{ marginTop: 8 }}>
            <span>Target Station</span>
            <select
              className="dt-select"
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
            >
              {bindableNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} ({n.id})
                </option>
              ))}
            </select>
          </label>
          <TimeStudyScrubber targetNodeId={targetNodeId} initialIntervals={intervals} />
        </>
      )}
    </section>
  );
};
