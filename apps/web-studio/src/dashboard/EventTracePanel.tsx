import React, { useMemo, useState } from 'react';
import { useStudioStore } from '../state/studioStore.js';

function formatTraceTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${ss}`;
}

export const EventTracePanel: React.FC = () => {
  const eventTrace = useStudioStore((state) => state.eventTrace);
  const [filter, setFilter] = useState('');

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const reversed = [...eventTrace].reverse();
    if (!q) return reversed;
    return reversed.filter(
      (entry) =>
        entry.nodeId.toLowerCase().includes(q) ||
        entry.type.toLowerCase().includes(q) ||
        entry.detail.toLowerCase().includes(q),
    );
  }, [eventTrace, filter]);

  return (
    <section aria-label="Simulation Event Trace" className="dt-dashboard">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Live Event Trace</h2>
        <span className="dt-badge">{rows.length}</span>
      </div>

      <div className="dt-exp-form">
        <label className="dt-field">
          <span>Filter (station, event, SKU)</span>
          <input
            type="text"
            aria-label="Filter trace events"
            placeholder="e.g. highbay-rack-1, transport, SKU-A"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="dt-empty-copy">Run or step the simulation to inspect discrete events, setups, and AGV dispatches.</p>
      ) : (
        <div className="dt-table-wrap">
          <table className="dt-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Event</th>
                <th>Station</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry, idx) => (
                <tr key={`${entry.time}-${entry.type}-${entry.nodeId}-${idx}`}>
                  <td>{formatTraceTime(entry.time)}</td>
                  <td>{entry.type}</td>
                  <td>{entry.nodeId}</td>
                  <td>{entry.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
