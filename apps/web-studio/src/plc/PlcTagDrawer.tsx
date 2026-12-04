import React, { useState } from 'react';
import {
  importRsLogixCsv,
  importRsLogixL5x,
  SoftPlcDriver,
  TagTable,
  WebSerialModbusRtuDriver,
  WsBridgeClientDriver,
  type PlcDriver,
} from '@digitwin/plc-bridge';
import { useStudioStore } from '../state/studioStore.js';

export type PlcDriverMode = 'soft-plc' | 'web-serial' | 'ws-bridge' | 'tauri-native';

export interface PlcTagDrawerProps {
  onApplyTagTable: (table: TagTable) => void;
}

const DEFAULT_SOFT_PLC = `// Conveyor interlock & jam detection\nrunCmd := NOT photoeyeExit;\n`;

export const PlcTagDrawer: React.FC<PlcTagDrawerProps> = ({ onApplyTagTable }) => {
  const plcTags = useStudioStore((state) => state.document.plcTags);
  const editDocument = useStudioStore((state) => state.editDocument);

  const [driverMode, setDriverMode] = useState<PlcDriverMode>('soft-plc');
  const [softPlcScript, setSoftPlcScript] = useState(DEFAULT_SOFT_PLC);
  const [wsUrl, setWsUrl] = useState('ws://127.0.0.1:4840');
  const [wsToken, setWsToken] = useState('');
  const [rsLogixText, setRsLogixText] = useState('');
  const [status, setStatus] = useState<string>('Disconnected');
  const [error, setError] = useState<string | null>(null);

  const handleConnect = async () => {
    setError(null);
    try {
      let driver: PlcDriver;
      if (driverMode === 'soft-plc') {
        driver = new SoftPlcDriver(softPlcScript);
      } else if (driverMode === 'web-serial') {
        driver = new WebSerialModbusRtuDriver({ unitId: 1 });
      } else {
        driver = new WsBridgeClientDriver({ url: wsUrl, token: wsToken });
      }
      await driver.connect();
      const table = new TagTable(plcTags, driver);
      onApplyTagTable(table);
      setStatus(`Connected (${driver.name})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus('Disconnected');
    }
  };

  const handleImportRsLogix = () => {
    setError(null);
    const trimmed = rsLogixText.trim();
    if (!trimmed) return;
    try {
      const imported = trimmed.startsWith('<')
        ? importRsLogixL5x(trimmed)
        : importRsLogixCsv(trimmed);
      if (imported.length === 0) {
        setError('No valid TAG entries found in RSLogix CSV/L5X input.');
        return;
      }
      editDocument((doc) => {
        const existingByAddr = new Set(doc.plcTags.map((t) => t.address));
        const additions = imported.filter((t) => !existingByAddr.has(t.address));
        if (additions.length === 0) return doc;
        return { ...doc, plcTags: [...doc.plcTags, ...additions] };
      });
      setStatus(`Imported ${imported.length} RSLogix tag(s)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section aria-label="PLC Tag Table and I/O Monitor" className="dt-panel dt-plc-drawer">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">PLC / I/O Bridge</h2>
        <span className="dt-kpi-sub">{status}</span>
      </div>

      <div className="dt-exp-form">
        <label className="dt-field">
          <span>Driver</span>
          <select
            className="dt-select"
            value={driverMode}
            onChange={(e) => setDriverMode(e.target.value as PlcDriverMode)}
          >
            <option value="soft-plc">Soft-PLC (Browser AST)</option>
            <option value="web-serial">Web Serial Modbus RTU</option>
            <option value="ws-bridge">Local WS Bridge (OPC-UA / Modbus TCP / CIP)</option>
            <option value="tauri-native">Tauri Native Sidecar</option>
          </select>
        </label>

        {(driverMode === 'ws-bridge' || driverMode === 'tauri-native') && (
          <>
            <label className="dt-field">
              <span>Bridge URL</span>
              <input value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} />
            </label>
            <label className="dt-field">
              <span>Bridge Token</span>
              <input type="password" value={wsToken} onChange={(e) => setWsToken(e.target.value)} />
            </label>
          </>
        )}

        <button type="button" className="dt-btn dt-btn-primary" onClick={handleConnect}>
          Connect Driver
        </button>
      </div>

      {driverMode === 'soft-plc' && (
        <label className="dt-field">
          <span>Soft-PLC Logic</span>
          <textarea
            rows={4}
            value={softPlcScript}
            onChange={(e) => setSoftPlcScript(e.target.value)}
          />
        </label>
      )}

      <div className="dt-chart-block">
        <label className="dt-field">
          <span>RSLogix Import (CSV or L5X)</span>
          <textarea
            rows={3}
            aria-label="RSLogix Import"
            placeholder="Paste Studio 5000 CSV or L5X XML..."
            value={rsLogixText}
            onChange={(e) => setRsLogixText(e.target.value)}
          />
        </label>
        <button type="button" className="dt-btn" onClick={handleImportRsLogix}>
          Import RSLogix Tags
        </button>
      </div>

      {error && (
        <p role="alert" className="dt-error-copy">
          {error}
        </p>
      )}

      <div className="dt-chart-block">
        <h3 className="dt-chart-title">Bound Tags ({plcTags.length})</h3>
        <div className="dt-table-wrap">
          <table className="dt-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Dir</th>
                <th>Type</th>
                <th>Address</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {plcTags.map((tag) => (
                <tr key={tag.id}>
                  <td>{tag.id}</td>
                  <td>{tag.direction}</td>
                  <td>{tag.dataType}</td>
                  <td>{tag.address}</td>
                  <td>{`${tag.simTarget.nodeId}.${tag.simTarget.property}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
