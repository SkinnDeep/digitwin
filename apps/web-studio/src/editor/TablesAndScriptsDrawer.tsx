import React, { useState } from 'react';
import {
  executeFlexScript,
  SeededRng,
  type GlobalTable,
  type LabelValue,
} from '@digitwin/des-core';
import { useStudioStore } from '../state/studioStore.js';

function parseCellValue(raw: string): LabelValue {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && Number.isFinite(Number(trimmed))) return Number(trimmed);
  return raw;
}

const SCRIPT_SNIPPETS: Array<{ label: string; code: string }> = [
  {
    label: 'Table Lookup',
    code: 'let cycle = lookup("SkuSpecTable", "sku", item.type, "cycleSec");\nlog("Cycle for " + item.type + " = " + cycle);\nreturn cycle;',
  },
  {
    label: 'Label Stamp',
    code: 'item.priority = item.type == "PRO-RUSH" ? 1 : 2;\nsetLabel("inspected", true);\nreturn item.priority;',
  },
  {
    label: 'Conditional Rework',
    code: 'if (bernoulli(0.15)) {\n  item.defect = true;\n  setParam("TotalReworked", param("TotalReworked") + 1);\n}\nreturn item.defect;',
  },
  {
    label: 'Dynamic Route',
    code: 'if (item.priority == 1) {\n  routeTo("express-lane");\n} else {\n  sendToPort(0);\n}',
  },
];

export const TablesAndScriptsDrawer: React.FC = () => {
  const document = useStudioStore((state) => state.document);
  const kpiSnapshot = useStudioStore((state) => state.kpiSnapshot);
  const editDocument = useStudioStore((state) => state.editDocument);

  const [subTab, setSubTab] = useState<'tables' | 'params' | 'console'>('tables');
  const [newParamKey, setNewParamKey] = useState('TargetCycleMult');
  const [newParamVal, setNewParamVal] = useState('1');
  const [newTableName, setNewTableName] = useState('CycleTable');
  const [testSku, setTestSku] = useState('PRO-A');
  const [consoleCode, setConsoleCode] = useState(
    'let t = table("SkuSpecTable", 0, 1);\nlog("Test run for " + item.type);\nreturn t;',
  );
  const [consoleOutput, setConsoleOutput] = useState<string | null>(null);

  const tables = document.tables;
  const parameters = document.parameters;
  const runtimeParams = kpiSnapshot?.parameters;
  const runtimeLists = kpiSnapshot?.lists;
  const scriptLogs = kpiSnapshot?.scriptLogs;

  const updateTables = (updater: (prev: GlobalTable[]) => GlobalTable[]) => {
    editDocument((doc) => ({
      ...doc,
      tables: updater(doc.tables ?? []),
    }));
  };

  const handleAddTable = () => {
    const name = newTableName.trim() || `Table ${(tables?.length ?? 0) + 1}`;
    const id = `tbl-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    updateTables((prev) => [
      ...prev,
      {
        id,
        name,
        columns: ['sku', 'value'],
        rows: [['PRO-A', 10]],
      },
    ]);
  };

  const handleAddParam = () => {
    const k = newParamKey.trim();
    if (!k) return;
    const val = parseCellValue(newParamVal);
    editDocument((doc) => ({
      ...doc,
      parameters: {
        ...(doc.parameters ?? {}),
        [k]: val,
      },
    }));
  };

  const handleRunTest = () => {
    const logs: string[] = [];
    const paramsCopy: Record<string, LabelValue> = { ...(parameters ?? {}) };
    const item = {
      id: 1,
      type: testSku.trim() || 'Part',
      age: 0,
      labels: {} as Record<string, LabelValue>,
    };
    try {
      const res = executeFlexScript(consoleCode, {
        item,
        sim: {
          time: kpiSnapshot?.simTime ?? 0,
          wip: kpiSnapshot?.totalWip ?? 0,
          throughput: kpiSnapshot?.totalThroughput ?? 0,
        },
        station: {
          id: 'console',
          name: 'Script Console',
          wip: 0,
          state: 'idle',
          throughput: 0,
        },
        parameters: paramsCopy,
        tables: tables ?? [],
        rng: new SeededRng(document.metadata.seed),
        onLog: (msg) => logs.push(msg),
      });
      setConsoleOutput(
        `Return: ${String(res.value ?? 'undefined')} | Labels: ${JSON.stringify(item.labels)} | Logs: ${logs.join('; ') || '—'}`,
      );
    } catch (err) {
      setConsoleOutput(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <section aria-label="Scripts and Tables" className="dt-panel dt-dashboard">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">FlexScript &amp; Data</h2>
      </div>

      <div className="dt-tabs" role="tablist" aria-label="Scripts Subtabs">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'tables'}
          className="dt-tab"
          onClick={() => setSubTab('tables')}
        >
          Global Tables
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'params'}
          className="dt-tab"
          onClick={() => setSubTab('params')}
        >
          Parameters
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'console'}
          className="dt-tab"
          onClick={() => setSubTab('console')}
        >
          Script Console
        </button>
      </div>

      {subTab === 'tables' && (
        <div className="dt-chart-block">
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>New Table Name</span>
              <input
                type="text"
                aria-label="New table name"
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
              />
            </label>
            <button type="button" className="dt-btn" onClick={handleAddTable}>
              + Add Global Table
            </button>
          </div>

          {!tables || tables.length === 0 ? (
            <p className="dt-empty-copy">
              No Global Tables defined yet. Add a lookup table to drive cycle times, scrap rates, and BOMs via FlexScript.
            </p>
          ) : (
            tables.map((tbl) => (
              <div key={tbl.id} className="dt-chart-block">
                <div className="dt-panel-header">
                  <strong className="dt-chart-title">{tbl.name}</strong>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="dt-btn"
                      onClick={() =>
                        updateTables((prev) =>
                          prev.map((t) =>
                            t.id === tbl.id
                              ? { ...t, rows: [...t.rows, t.columns.map(() => 0)] }
                              : t,
                          ),
                        )
                      }
                    >
                      + Row
                    </button>
                    <button
                      type="button"
                      className="dt-btn"
                      onClick={() => updateTables((prev) => prev.filter((t) => t.id !== tbl.id))}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <div className="dt-table-wrap">
                  <table className="dt-table">
                    <thead>
                      <tr>
                        {tbl.columns.map((col, cIdx) => (
                          <th key={`${tbl.id}-h-${cIdx}`}>{col}</th>
                        ))}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {tbl.rows.map((row, rIdx) => (
                        <tr key={`${tbl.id}-r-${rIdx}`}>
                          {tbl.columns.map((_, cIdx) => (
                            <td key={`${tbl.id}-c-${rIdx}-${cIdx}`}>
                              <input
                                type="text"
                                aria-label={`${tbl.name} r${rIdx} c${cIdx}`}
                                style={{ width: '74px' }}
                                defaultValue={String(row[cIdx] ?? '')}
                                key={`${tbl.id}-${rIdx}-${cIdx}-${String(row[cIdx] ?? '')}`}
                                onBlur={(e) => {
                                  const nextVal = parseCellValue(e.target.value);
                                  updateTables((prev) =>
                                    prev.map((t) =>
                                      t.id === tbl.id
                                        ? {
                                            ...t,
                                            rows: t.rows.map((r, ri) =>
                                              ri === rIdx
                                                ? r.map((cell, ci) => (ci === cIdx ? nextVal : cell))
                                                : r,
                                            ),
                                          }
                                        : t,
                                    ),
                                  );
                                }}
                              />
                            </td>
                          ))}
                          <td>
                            <button
                              type="button"
                              className="dt-btn"
                              onClick={() =>
                                updateTables((prev) =>
                                  prev.map((t) =>
                                    t.id === tbl.id
                                      ? { ...t, rows: t.rows.filter((_, ri) => ri !== rIdx) }
                                      : t,
                                  ),
                                )
                              }
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'params' && (
        <div className="dt-chart-block">
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Parameter Name</span>
              <input
                type="text"
                aria-label="Parameter name"
                value={newParamKey}
                onChange={(e) => setNewParamKey(e.target.value)}
              />
            </label>
            <label className="dt-field">
              <span>Initial Value</span>
              <input
                type="text"
                aria-label="Parameter value"
                value={newParamVal}
                onChange={(e) => setNewParamVal(e.target.value)}
              />
            </label>
            <button type="button" className="dt-btn" onClick={handleAddParam}>
              + Add Parameter
            </button>
          </div>

          {!parameters || Object.keys(parameters).length === 0 ? (
            <p className="dt-empty-copy">No model parameters configured yet.</p>
          ) : (
            <div className="dt-table-wrap">
              <table className="dt-table">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Initial</th>
                    <th>Live Runtime</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(parameters).map(([key, val]) => (
                    <tr key={key}>
                      <td>{key}</td>
                      <td>
                        <input
                          type="text"
                          aria-label={`Param ${key}`}
                          style={{ width: '76px' }}
                          defaultValue={String(val)}
                          key={`${key}:${String(val)}`}
                          onBlur={(e) => {
                            const nextVal = parseCellValue(e.target.value);
                            editDocument((doc) => ({
                              ...doc,
                              parameters: { ...(doc.parameters ?? {}), [key]: nextVal },
                            }));
                          }}
                        />
                      </td>
                      <td data-testid={`live-param-${key}`}>
                        {runtimeParams && key in runtimeParams ? String(runtimeParams[key]) : '—'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="dt-btn"
                          onClick={() =>
                            editDocument((doc) => {
                              const next = { ...(doc.parameters ?? {}) };
                              delete next[key];
                              return { ...doc, parameters: next };
                            })
                          }
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {runtimeLists && Object.keys(runtimeLists).length > 0 && (
            <div className="dt-chart-block">
              <h3 className="dt-chart-title">Active Process Flow Lists</h3>
              <div className="dt-scenario-list">
                {Object.entries(runtimeLists).map(([listName, len]) => (
                  <div key={listName} className="dt-edge-row">
                    <span>{listName}</span>
                    <strong>{len} queued</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'console' && (
        <div className="dt-chart-block">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
            {SCRIPT_SNIPPETS.map((snippet) => (
              <button
                key={snippet.label}
                type="button"
                className="dt-btn"
                onClick={() => setConsoleCode(snippet.code)}
              >
                {snippet.label}
              </button>
            ))}
          </div>
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Test SKU / Item Type</span>
              <input
                type="text"
                aria-label="Test item type"
                value={testSku}
                onChange={(e) => setTestSku(e.target.value)}
              />
            </label>
            <label className="dt-field" style={{ gridColumn: '1 / -1' }}>
              <span>FlexScript Evaluator</span>
              <textarea
                aria-label="FlexScript code"
                rows={5}
                style={{ fontFamily: 'monospace', fontSize: 12 }}
                value={consoleCode}
                onChange={(e) => setConsoleCode(e.target.value)}
              />
            </label>
            <button type="button" className="dt-btn dt-btn-primary" onClick={handleRunTest}>
              Run Test Script
            </button>
          </div>
          {consoleOutput && (
            <p className="dt-banner dt-banner-info" role="status" style={{ marginTop: 6 }}>
              {consoleOutput}
            </p>
          )}

          <div className="dt-chart-block">
            <h3 className="dt-chart-title">Simulation Script Logs ({scriptLogs?.length ?? 0})</h3>
            {!scriptLogs || scriptLogs.length === 0 ? (
              <p className="dt-empty-copy">Run a model containing `log(...)` triggers or CustomCode activities to stream script logs here.</p>
            ) : (
              <div className="dt-table-wrap">
                <table className="dt-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Station</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...scriptLogs].reverse().map((entry, idx) => (
                      <tr key={`${entry.time}-${idx}`}>
                        <td>{entry.time.toFixed(1)}s</td>
                        <td>{entry.nodeId}</td>
                        <td>{entry.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
