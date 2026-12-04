import React, { useMemo, useState } from 'react';
import { fitDistributions, type TimeStudyInterval } from '@digitwin/vision-ai';
import { useStudioStore } from '../state/studioStore.js';

export interface TimeStudyScrubberProps {
  targetNodeId: string;
  initialIntervals: TimeStudyInterval[];
}

export const TimeStudyScrubber: React.FC<TimeStudyScrubberProps> = ({
  targetNodeId,
  initialIntervals,
}) => {
  const editDocument = useStudioStore((state) => state.editDocument);
  const [intervals, setIntervals] = useState<TimeStudyInterval[]>(initialIntervals);
  const [status, setStatus] = useState<string | null>(null);

  const activeSamples = useMemo(
    () => intervals.filter((item) => !item.excluded).map((item) => item.durationSec),
    [intervals],
  );

  const candidates = useMemo(() => {
    if (activeSamples.length < 2) return [];
    try {
      return fitDistributions(activeSamples);
    } catch {
      return [];
    }
  }, [activeSamples]);

  const bestFit = candidates[0] ?? null;

  const toggleExclude = (id: string) => {
    setIntervals((prev) =>
      prev.map((item) => (item.id === id ? { ...item, excluded: !item.excluded } : item)),
    );
  };

  const handleBindBestFit = () => {
    if (!bestFit) return;
    editDocument((doc) => ({
      ...doc,
      nodes: doc.nodes.map((node) => {
        if (node.id !== targetNodeId) return node;
        if (node.kind === 'processor') {
          return { ...node, processTime: bestFit.spec };
        }
        if (node.kind === 'rotaryTable') {
          return { ...node, dwellTime: bestFit.spec };
        }
        if (node.kind === 'source') {
          return { ...node, interarrival: bestFit.spec };
        }
        return node;
      }),
    }));
    setStatus(`Bound ${bestFit.spec.type} distribution to ${targetNodeId}.`);
  };

  return (
    <div className="dt-chart-block">
      <div className="dt-panel-header">
        <h3 className="dt-chart-title">Time-Study Outlier Scrubber ({activeSamples.length} active)</h3>
        <button
          type="button"
          className="dt-btn dt-btn-primary"
          disabled={!bestFit}
          onClick={handleBindBestFit}
        >
          Bind Best Fit
        </button>
      </div>

      {bestFit && (
        <p className="dt-kpi-sub">
          Top Fit: <strong>{bestFit.spec.type}</strong> (KS D = {bestFit.ksStatistic.toFixed(4)})
        </p>
      )}
      {status && <p className="dt-empty-copy">{status}</p>}

      <div className="dt-table-wrap">
        <table className="dt-table">
          <thead>
            <tr>
              <th>Exclude</th>
              <th>ID</th>
              <th>Phase</th>
              <th>Duration (s)</th>
            </tr>
          </thead>
          <tbody>
            {intervals.map((item) => (
              <tr key={item.id} style={{ opacity: item.excluded ? 0.5 : 1 }}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Exclude ${item.id}`}
                    checked={item.excluded}
                    onChange={() => toggleExclude(item.id)}
                  />
                </td>
                <td>{item.id}</td>
                <td>{item.phase}</td>
                <td>{item.durationSec.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
