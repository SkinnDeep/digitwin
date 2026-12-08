import React, { useState } from 'react';
import {
  buildCalibratedDocument,
  computeMetricScale,
  type ExtractedLayout,
  type NormPoint,
} from '@digitwin/vision-ai';
import { useStudioStore } from '../state/studioStore.js';

export interface ScaleCalibrationCanvasProps {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  layout: ExtractedLayout;
}

export const ScaleCalibrationCanvas: React.FC<ScaleCalibrationCanvasProps> = ({
  imageUrl,
  imageWidth,
  imageHeight,
  layout,
}) => {
  const loadDocument = useStudioStore((state) => state.loadDocument);
  const setFloorOverlay = useStudioStore((state) => state.setFloorOverlay);
  const [p1, setP1] = useState<NormPoint>({ x: 0.2, y: 0.5 });
  const [p2, setP2] = useState<NormPoint>({ x: 0.7, y: 0.5 });
  const [pickingSecond, setPickingSecond] = useState(false);
  const [realMeters, setRealMeters] = useState(5);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const handleImageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    if (!pickingSecond) {
      setP1({ x, y });
      setPickingSecond(true);
    } else {
      setP2({ x, y });
      setPickingSecond(false);
    }
  };

  const handleSpawnLayout = () => {
    setError(null);
    setStatus(null);
    try {
      const scale = computeMetricScale(p1, p2, realMeters, imageWidth, imageHeight);
      const nextDoc = buildCalibratedDocument(layout, scale, 'Calibrated Floorplan');
      loadDocument(nextDoc);
      setFloorOverlay({
        url: imageUrl,
        widthMeters: scale.metersPerNormX,
        heightMeters: scale.metersPerNormY,
        visible: true,
      });
      setStatus(
        `Spawned ${nextDoc.nodes.length} calibrated station(s) across ${scale.metersPerNormX.toFixed(1)}m × ${scale.metersPerNormY.toFixed(1)}m.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="dt-chart-block">
      <h3 className="dt-chart-title">2-Point Metric Scale Calibration</h3>
      <div
        role="button"
        tabIndex={0}
        aria-label="Calibration Floorplan Surface"
        onClick={handleImageClick}
        onKeyDown={() => {}}
        style={{
          position: 'relative',
          width: '100%',
          cursor: 'crosshair',
          border: '1px solid var(--dt-hairline)',
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        <img src={imageUrl} alt="Floorplan calibration" style={{ display: 'block', width: '100%' }} />
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
        >
          <line
            x1={p1.x * 100}
            y1={p1.y * 100}
            x2={p2.x * 100}
            y2={p2.y * 100}
            stroke="#d97706"
            strokeWidth={1.2}
          />
          <circle cx={p1.x * 100} cy={p1.y * 100} r={1.8} fill="#d97706" />
          <circle cx={p2.x * 100} cy={p2.y * 100} r={1.8} fill="#d97706" />
        </svg>
      </div>

      <div className="dt-exp-form" style={{ marginTop: 8 }}>
        <label className="dt-field">
          <span>Known Span (m)</span>
          <input
            type="number"
            min={0.01}
            step={0.1}
            value={realMeters}
            onChange={(e) => setRealMeters(Number(e.target.value))}
          />
        </label>
        <button type="button" className="dt-btn dt-btn-primary" onClick={handleSpawnLayout}>
          Spawn Calibrated Nodes ({layout.stations.length})
        </button>
      </div>

      {status && <p className="dt-empty-copy">{status}</p>}
      {error && (
        <p role="alert" className="dt-error-copy">
          {error}
        </p>
      )}
    </div>
  );
};
