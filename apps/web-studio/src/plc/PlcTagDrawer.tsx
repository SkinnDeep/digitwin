import React, { useState } from 'react';
import {
  importRsLogixCsv,
  importRsLogixL5x,
  SoftPlcDriver,
  TagTable,
  WebSerialModbusRtuDriver,
  WsBridgeClientDriver,
  type PlcDriver,
  type PlcValue,
} from '@digitwin/plc-bridge';
import { useStudioStore } from '../state/studioStore.js';
import { isTauriRuntime, TauriNativeBridge } from './tauriBridge.js';

export type PlcDriverMode = 'soft-plc' | 'web-serial' | 'ws-bridge' | 'tauri-native';

export interface PlcTagDrawerProps {
  connected?: boolean;
  values?: Readonly<Record<string, PlcValue>>;
  onApplyTagTable: (table: TagTable | null, release?: () => Promise<void>) => void;
}

const DEFAULT_SOFT_PLC = `// Enable the infeed conveyor\nConvInfeed.RunCmd := TRUE;\n`;

export const PlcTagDrawer: React.FC<PlcTagDrawerProps> = ({ connected = false, values, onApplyTagTable }) => {
  const plcTags = useStudioStore((state) => state.document.plcTags);
  const editDocument = useStudioStore((state) => state.editDocument);

  const [driverMode, setDriverMode] = useState<PlcDriverMode>('soft-plc');
  const [softPlcScript, setSoftPlcScript] = useState(DEFAULT_SOFT_PLC);
  const [wsUrl, setWsUrl] = useState('ws://127.0.0.1:4840');
  const [wsToken, setWsToken] = useState('');
  const [nativeProtocol, setNativeProtocol] = useState('opcua');
  const [nativeEndpoint, setNativeEndpoint] = useState('');
  const [busy, setBusy] = useState(false);
  const [rsLogixText, setRsLogixText] = useState('');
  const [status, setStatus] = useState<string>('Disconnected');
  const [error, setError] = useState<string | null>(null);

  const handleConnect = async () => {
    setError(null);
    setBusy(true);
    let startedNative: TauriNativeBridge | undefined;
    try {
      let driver: PlcDriver;
      if (driverMode === 'soft-plc') {
        driver = new SoftPlcDriver(softPlcScript);
      } else if (driverMode === 'web-serial') {
        driver = new WebSerialModbusRtuDriver({ unitId: 1 });
      } else {
        if (driverMode === 'tauri-native') {
          const url = new URL(wsUrl);
          if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' || !url.port) {
            throw new Error('Enter a loopback bridge URL with an explicit port.');
          }
          const nativeBridge = new TauriNativeBridge();
          await nativeBridge.startBridge(nativeProtocol, nativeEndpoint.trim(), wsToken, Number(url.port),
            useStudioStore.getState().exportJson());
          startedNative = nativeBridge;
        }
        driver = new WsBridgeClientDriver({ url: wsUrl, token: wsToken });
      }
      await driver.connect();
      const table = new TagTable(plcTags, driver);
      const nativeBridge = startedNative;
      onApplyTagTable(table, nativeBridge && (() => nativeBridge.stopBridge()));
      setStatus(`Connected (${driver.name})`);
    } catch (err) {
      await startedNative?.stopBridge().catch(() => undefined);
      setError(err instanceof Error ? err.message : String(err));
      setStatus('Disconnected');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = () => {
    onApplyTagTable(null);
    setError(null);
    setStatus('Disconnected');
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
        <span className="dt-kpi-sub">{!connected && status.startsWith('Connected') ? 'Disconnected' : status}</span>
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
            {isTauriRuntime() && <option value="tauri-native">Desktop PLC Bridge</option>}
          </select>
        </label>

        {driverMode === 'tauri-native' && <>
          <label className="dt-field">
            <span>PLC protocol</span>
            <select value={nativeProtocol} onChange={event => setNativeProtocol(event.target.value)}>
              <option value="opcua">OPC-UA</option>
              <option value="modbus-tcp">Modbus TCP</option>
              <option value="ethernet-ip">EtherNet/IP</option>
            </select>
          </label>
          <label className="dt-field">
            <span>PLC endpoint</span>
            <input value={nativeEndpoint} onChange={event => setNativeEndpoint(event.target.value)} />
          </label>
        </>}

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

        <button type="button" className="dt-btn dt-btn-primary" disabled={busy || connected} onClick={handleConnect}>
          {busy ? 'Connecting…' : 'Connect Driver'}
        </button>
        {connected && <button type="button" className="dt-btn" onClick={handleDisconnect}>Disconnect</button>}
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
                <th>Value</th>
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
                  <td>{values && Object.hasOwn(values, tag.id) ? String(values[tag.id]) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
