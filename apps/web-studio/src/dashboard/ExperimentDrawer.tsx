import React, { useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  runExperiment,
  type ExperimentConfig,
  type ExperimentResult,
  type KpiSnapshot,
  type SimModelDocument,
} from '@digitwin/des-core';
import { useStudioStore } from '../state/studioStore.js';
import type { ExperimentWorkerRequest, ExperimentWorkerResponse } from '../workers/experiment.worker.js';
import { downloadCsvFile, exportKpiToCsv } from './exporters.js';
import {
  buildGridSweepCandidates,
  rankOptimizationResults,
  type OptimizerGoal,
  type RankedOptimizationCandidate,
} from './optimizer.js';
import {
  applyScenarioToDocument,
  type ExperimentScenario,
  type ScenarioOverride,
} from './scenarios.js';

const EMPTY_KPI_SNAPSHOT: KpiSnapshot = {
  simTime: 0,
  totalThroughput: 0,
  totalWip: 0,
  oee: 0,
  meanLeadTime: 0,
  leadTimeSamples: [],
  stations: {},
};

function runExperimentInWorker(
  workerRef: React.MutableRefObject<Worker | null>,
  requestIdRef: React.MutableRefObject<number>,
  document: SimModelDocument,
  config: ExperimentConfig,
): Promise<ExperimentResult> {
  if (typeof Worker === 'undefined') {
    return Promise.resolve().then(() => runExperiment(document, config));
  }

  return new Promise((resolve, reject) => {
    try {
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('../workers/experiment.worker.ts', import.meta.url), {
          type: 'module',
        });
      }
      const worker = workerRef.current;
      const id = ++requestIdRef.current;

      const handleMessage = (event: MessageEvent<ExperimentWorkerResponse>) => {
        if (event.data.id !== id) return;
        cleanup();
        if (event.data.ok) resolve(event.data.result);
        else reject(new Error(event.data.error));
      };

      const handleError = (event: ErrorEvent) => {
        cleanup();
        reject(new Error(event.message || 'Experiment worker failed'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);
      worker.postMessage({ id, document, config } satisfies ExperimentWorkerRequest);
    } catch {
      resolve(runExperiment(document, config));
    }
  });
}

export const ExperimentDrawer: React.FC = () => {
  const document = useStudioStore((state) => state.document);
  const kpiSnapshot = useStudioStore((state) => state.kpiSnapshot);

  const defaultConfig = document.experiments[0];
  const [replications, setReplications] = useState(defaultConfig?.replications ?? 10);
  const [warmupDuration, setWarmupDuration] = useState(defaultConfig?.warmupDuration ?? 600);
  const [runDuration, setRunDuration] = useState(defaultConfig?.runDuration ?? 28800);
  const [baseSeed, setBaseSeed] = useState(defaultConfig?.baseSeed ?? document.metadata.seed);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExperimentResult | null>(null);

  const [scenarios, setScenarios] = useState<ExperimentScenario[]>([]);
  const [overrideKind, setOverrideKind] = useState<ScenarioOverride['kind']>('processTimeScale');
  const [overrideTarget, setOverrideTarget] = useState('');
  const [overrideValue, setOverrideValue] = useState(0.8);
  const [scenarioName, setScenarioName] = useState('Faster Cycle (0.8x)');
  const [scenarioResults, setScenarioResults] = useState<Array<{ name: string; result: ExperimentResult }>>([]);

  const [optKind, setOptKind] = useState<ScenarioOverride['kind']>('resourceCapacity');
  const [optTarget, setOptTarget] = useState('');
  const [optValuesText, setOptValuesText] = useState('1, 2, 3, 4');
  const [optGoal, setOptGoal] = useState<OptimizerGoal>('maxThroughput');
  const [optRanked, setOptRanked] = useState<RankedOptimizationCandidate[]>([]);
  const [optEnableGrid, setOptEnableGrid] = useState(false);
  const [optKind2, setOptKind2] = useState<ScenarioOverride['kind']>('processTimeScale');
  const [optTarget2, setOptTarget2] = useState('');
  const [optValuesText2, setOptValuesText2] = useState('0.8, 1.0');

  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const targetChoices = (() => {
    if (overrideKind === 'resourceCapacity') {
      return document.resources.map((r) => ({ id: r.id, label: `${r.name} (cap ${r.capacity})` }));
    }
    if (overrideKind === 'conveyorSpeed') {
      return document.nodes.filter((n) => n.kind === 'conveyor').map((n) => ({ id: n.id, label: n.name }));
    }
    if (overrideKind === 'queueCapacity') {
      return document.nodes.filter((n) => n.kind === 'queue').map((n) => ({ id: n.id, label: n.name }));
    }
    return document.nodes
      .filter((n) => n.kind === 'processor' || n.kind === 'combiner' || n.kind === 'separator')
      .map((n) => ({ id: n.id, label: n.name }));
  })();
  const resolvedTarget = targetChoices.find((c) => c.id === overrideTarget)?.id ?? targetChoices[0]?.id ?? '';

  const optChoices = (() => {
    if (optKind === 'resourceCapacity') {
      return document.resources.map((r) => ({ id: r.id, label: `${r.name} (cap ${r.capacity})` }));
    }
    if (optKind === 'conveyorSpeed') {
      return document.nodes.filter((n) => n.kind === 'conveyor').map((n) => ({ id: n.id, label: n.name }));
    }
    if (optKind === 'queueCapacity') {
      return document.nodes.filter((n) => n.kind === 'queue').map((n) => ({ id: n.id, label: n.name }));
    }
    return document.nodes
      .filter((n) => n.kind === 'processor' || n.kind === 'combiner' || n.kind === 'separator')
      .map((n) => ({ id: n.id, label: n.name }));
  })();
  const resolvedOptTarget = optChoices.find((c) => c.id === optTarget)?.id ?? optChoices[0]?.id ?? '';

  const optChoices2 = (() => {
    if (optKind2 === 'resourceCapacity') {
      return document.resources.map((r) => ({ id: r.id, label: `${r.name} (cap ${r.capacity})` }));
    }
    if (optKind2 === 'conveyorSpeed') {
      return document.nodes.filter((n) => n.kind === 'conveyor').map((n) => ({ id: n.id, label: n.name }));
    }
    if (optKind2 === 'queueCapacity') {
      return document.nodes.filter((n) => n.kind === 'queue').map((n) => ({ id: n.id, label: n.name }));
    }
    return document.nodes
      .filter((n) => n.kind === 'processor' || n.kind === 'combiner' || n.kind === 'separator')
      .map((n) => ({ id: n.id, label: n.name }));
  })();
  const resolvedOptTarget2 = optChoices2.find((c) => c.id === optTarget2)?.id ?? optChoices2[0]?.id ?? '';

  const buildConfig = (): ExperimentConfig => ({
    id: defaultConfig?.id ?? 'exp-1',
    name: defaultConfig?.name ?? 'Monte Carlo Run',
    replications: Math.max(1, Math.floor(replications)),
    warmupDuration: Math.max(0, warmupDuration),
    runDuration: Math.max(1, runDuration),
    baseSeed: baseSeed >>> 0,
  });

  const handleRun = async (event: React.FormEvent) => {
    event.preventDefault();
    setRunning(true);
    setError(null);
    const config = buildConfig();

    try {
      const next = await runExperimentInWorker(workerRef, requestIdRef, document, config);
      setResult(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleAddScenario = () => {
    if (!resolvedTarget || !Number.isFinite(overrideValue) || overrideValue <= 0) return;
    setScenarios((prev) => [
      ...prev,
      {
        id: `scen-${prev.length + 1}`,
        name: scenarioName.trim() || `Scenario ${prev.length + 1}`,
        overrides: [{ kind: overrideKind, targetId: resolvedTarget, value: overrideValue }],
      },
    ]);
  };

  const handleCompareScenarios = async () => {
    setRunning(true);
    setError(null);
    const config = buildConfig();
    try {
      const baseline = await runExperimentInWorker(workerRef, requestIdRef, document, config);
      const compared: Array<{ name: string; result: ExperimentResult }> = [
        { name: 'Baseline', result: baseline },
      ];
      for (const scenario of scenarios) {
        const modDoc = applyScenarioToDocument(document, scenario);
        const res = await runExperimentInWorker(workerRef, requestIdRef, modDoc, {
          ...config,
          id: scenario.id,
          name: scenario.name,
        });
        compared.push({ name: scenario.name, result: res });
      }
      setScenarioResults(compared);
      setResult(baseline);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleExport = () => {
    if (!result) return;
    downloadCsvFile('digitwin-experiment.csv', exportKpiToCsv(kpiSnapshot ?? EMPTY_KPI_SNAPSHOT, result));
  };

  const handleRunSweep = async () => {
    if (!resolvedOptTarget) return;
    const values = optValuesText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    const config = buildConfig();
    const values2 = optValuesText2
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    const candidates = buildGridSweepCandidates(
      {
        targetKind: optKind,
        targetId: resolvedOptTarget,
        values,
        replications: config.replications,
        runDuration: config.runDuration,
        warmupDuration: config.warmupDuration,
      },
      optEnableGrid && resolvedOptTarget2
        ? {
            targetKind: optKind2,
            targetId: resolvedOptTarget2,
            values: values2,
            replications: config.replications,
            runDuration: config.runDuration,
            warmupDuration: config.warmupDuration,
          }
        : undefined,
    );
    if (candidates.length === 0) {
      setError('Enter one or more positive candidate numbers (e.g. 1, 2, 3, 4).');
      return;
    }

    setRunning(true);
    setError(null);
    try {
      const evaluated: Array<{ scenario: ExperimentScenario; result: ExperimentResult }> = [];
      for (const scenario of candidates) {
        const modDoc = applyScenarioToDocument(document, scenario);
        const res = await runExperimentInWorker(workerRef, requestIdRef, modDoc, {
          ...config,
          id: scenario.id,
          name: scenario.name,
        });
        evaluated.push({ scenario, result: res });
      }
      const ranked = rankOptimizationResults(evaluated, optGoal);
      setOptRanked(ranked);
      if (ranked[0]) {
        setResult(ranked[0].result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleApplyBestCandidate = () => {
    const best = optRanked[0];
    if (!best) return;
    useStudioStore.getState().editDocument((doc) => applyScenarioToDocument(doc, best.scenario));
  };

  const baselineMean = scenarioResults[0]?.result.summary.throughput.mean ?? 0;

  return (
    <section aria-label="Monte Carlo Experimenter" className="dt-panel dt-experimenter">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Monte Carlo Experimenter</h2>
        {result && (
          <button type="button" className="dt-btn" onClick={handleExport}>
            Export Experiment CSV
          </button>
        )}
      </div>

      <form className="dt-exp-form" onSubmit={handleRun}>
        <label className="dt-field">
          <span>Replications</span>
          <input
            type="number"
            min={1}
            max={200}
            value={replications}
            onChange={(e) => setReplications(Number(e.target.value))}
          />
        </label>
        <label className="dt-field">
          <span>Warm-up (s)</span>
          <input
            type="number"
            min={0}
            value={warmupDuration}
            onChange={(e) => setWarmupDuration(Number(e.target.value))}
          />
        </label>
        <label className="dt-field">
          <span>Run Duration (s)</span>
          <input
            type="number"
            min={1}
            value={runDuration}
            onChange={(e) => setRunDuration(Number(e.target.value))}
          />
        </label>
        <label className="dt-field">
          <span>Base Seed</span>
          <input
            type="number"
            min={0}
            value={baseSeed}
            onChange={(e) => setBaseSeed(Number(e.target.value))}
          />
        </label>
        <button type="submit" className="dt-btn dt-btn-primary" disabled={running}>
          {running ? 'Running Replications…' : 'Run Experiment'}
        </button>
      </form>

      <div className="dt-chart-block">
        <h3 className="dt-chart-title">What-If Scenario Comparison</h3>
        <div className="dt-exp-form">
          <label className="dt-field">
            <span>Scenario Name</span>
            <input value={scenarioName} onChange={(e) => setScenarioName(e.target.value)} />
          </label>
          <label className="dt-field">
            <span>Parameter</span>
            <select
              className="dt-select"
              value={overrideKind}
              onChange={(e) => setOverrideKind(e.target.value as ScenarioOverride['kind'])}
            >
              <option value="processTimeScale">Process Time Scale (x)</option>
              <option value="resourceCapacity">Resource Capacity</option>
              <option value="conveyorSpeed">Conveyor Speed (m/s)</option>
              <option value="queueCapacity">Queue Capacity</option>
            </select>
          </label>
          <label className="dt-field">
            <span>Target</span>
            <select
              className="dt-select"
              value={resolvedTarget}
              onChange={(e) => setOverrideTarget(e.target.value)}
            >
              {targetChoices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="dt-field">
            <span>Value</span>
            <input
              type="number"
              step={0.1}
              min={0.05}
              value={overrideValue}
              onChange={(e) => setOverrideValue(Number(e.target.value))}
            />
          </label>
          <button type="button" className="dt-btn" disabled={!resolvedTarget} onClick={handleAddScenario}>
            + Add Scenario
          </button>
          <button
            type="button"
            className="dt-btn dt-btn-primary"
            disabled={running || scenarios.length === 0}
            onClick={handleCompareScenarios}
          >
            Compare All ({scenarios.length + 1})
          </button>
        </div>

        {scenarios.length > 0 && (
          <div className="dt-scenario-list">
            {scenarios.map((s) => (
              <div key={s.id} className="dt-edge-row">
                <span>
                  {s.name}: {s.overrides[0]?.kind}({s.overrides[0]?.targetId}) = {s.overrides[0]?.value}
                </span>
                <button
                  type="button"
                  className="dt-btn"
                  onClick={() => setScenarios((prev) => prev.filter((item) => item.id !== s.id))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dt-chart-block">
        <h3 className="dt-chart-title">Automated Parameter Optimizer</h3>
        <div className="dt-exp-form">
          <label className="dt-field">
            <span>Parameter</span>
            <select
              className="dt-select"
              aria-label="Optimizer parameter"
              value={optKind}
              onChange={(e) => {
                setOptKind(e.target.value as ScenarioOverride['kind']);
                setOptTarget('');
              }}
            >
              <option value="resourceCapacity">Resource / Fleet Capacity</option>
              <option value="processTimeScale">Process Time Scale (x)</option>
              <option value="conveyorSpeed">Conveyor Speed (m/s)</option>
              <option value="queueCapacity">Queue Capacity</option>
            </select>
          </label>
          <label className="dt-field">
            <span>Target</span>
            <select
              className="dt-select"
              aria-label="Optimizer target"
              value={resolvedOptTarget}
              onChange={(e) => setOptTarget(e.target.value)}
            >
              {optChoices.length === 0 ? (
                <option value="">No matching targets</option>
              ) : (
                optChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="dt-field">
            <span>Candidate Values</span>
            <input
              type="text"
              aria-label="Sweep values"
              value={optValuesText}
              onChange={(e) => setOptValuesText(e.target.value)}
            />
          </label>
          <label className="dt-field">
            <span>Goal</span>
            <select
              className="dt-select"
              aria-label="Optimization goal"
              value={optGoal}
              onChange={(e) => setOptGoal(e.target.value as OptimizerGoal)}
            >
              <option value="maxThroughput">Maximize Throughput</option>
              <option value="minLeadTime">Minimize Lead Time</option>
              <option value="maxOee">Maximize OEE</option>
              <option value="maxProfit">Maximize Net Profit</option>
              <option value="minCostPerUnit">Minimize Cost / Unit</option>
            </select>
          </label>
          <label className="dt-library-check">
            <input
              type="checkbox"
              checked={optEnableGrid}
              onChange={(e) => setOptEnableGrid(e.target.checked)}
            />
            <span>Enable 2-Parameter Grid (DOE)</span>
          </label>
          {optEnableGrid && (
            <>
              <label className="dt-field">
                <span>Parameter 2</span>
                <select
                  className="dt-select"
                  aria-label="Optimizer parameter 2"
                  value={optKind2}
                  onChange={(e) => {
                    setOptKind2(e.target.value as ScenarioOverride['kind']);
                    setOptTarget2('');
                  }}
                >
                  <option value="resourceCapacity">Resource / Fleet Capacity</option>
                  <option value="processTimeScale">Process Time Scale (x)</option>
                  <option value="conveyorSpeed">Conveyor Speed (m/s)</option>
                  <option value="queueCapacity">Queue Capacity</option>
                </select>
              </label>
              <label className="dt-field">
                <span>Target 2</span>
                <select
                  className="dt-select"
                  aria-label="Optimizer target 2"
                  value={resolvedOptTarget2}
                  onChange={(e) => setOptTarget2(e.target.value)}
                >
                  {optChoices2.length === 0 ? (
                    <option value="">No matching targets</option>
                  ) : (
                    optChoices2.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label className="dt-field">
                <span>Values 2</span>
                <input
                  type="text"
                  aria-label="Sweep values 2"
                  value={optValuesText2}
                  onChange={(e) => setOptValuesText2(e.target.value)}
                />
              </label>
            </>
          )}
          <button
            type="button"
            className="dt-btn dt-btn-primary"
            disabled={running || !resolvedOptTarget}
            onClick={handleRunSweep}
          >
            Run Parameter Sweep
          </button>
          <button
            type="button"
            className="dt-btn"
            disabled={running || optRanked.length === 0}
            onClick={handleApplyBestCandidate}
          >
            Apply Best to Model
          </button>
        </div>

        {optRanked.length > 0 && (
          <div className="dt-table-wrap" style={{ marginTop: 6 }}>
            <table className="dt-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Candidate</th>
                  <th>Mean Out</th>
                  <th>Lead Time</th>
                  <th>OEE</th>
                  {optRanked[0]?.result.summary.netProfit !== undefined && <th>Net Profit</th>}
                </tr>
              </thead>
              <tbody>
                {optRanked.map((entry) => (
                  <tr key={entry.scenario.id}>
                    <td>{entry.rank === 1 ? '★ #1' : `#${entry.rank}`}</td>
                    <td>{entry.scenario.name}</td>
                    <td>{entry.result.summary.throughput.mean.toFixed(1)}</td>
                    <td>{entry.result.summary.meanLeadTime.mean.toFixed(2)}s</td>
                    <td>{(entry.result.summary.oee.mean * 100).toFixed(1)}%</td>
                    {optRanked[0]?.result.summary.netProfit !== undefined && (
                      <td>${entry.result.summary.netProfit?.mean.toFixed(0)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="dt-error-copy">
          {error}
        </p>
      )}

      {scenarioResults.length > 0 && (
        <div className="dt-chart-block">
          <h3 className="dt-chart-title">Scenario Throughput Comparison</h3>
          <div className="dt-chart-box">
            <ResponsiveContainer width="100%" height={150}>
              <BarChart
                data={scenarioResults.map((entry) => ({
                  name: entry.name,
                  throughput: Number(entry.result.summary.throughput.mean.toFixed(1)),
                }))}
                margin={{ top: 8, right: 8, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#d0d6dc" />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#222b35' }} />
                <YAxis tick={{ fontSize: 10, fill: '#222b35' }} />
                <Tooltip />
                <Bar dataKey="throughput" fill="#d97706" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="dt-table-wrap" style={{ marginTop: 6 }}>
            <table className="dt-table">
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th>Mean Out</th>
                  <th>95% CI</th>
                  <th>Delta</th>
                </tr>
              </thead>
              <tbody>
                {scenarioResults.map((entry, idx) => {
                  const mean = entry.result.summary.throughput.mean;
                  const deltaPct =
                    idx === 0 || baselineMean <= 0
                      ? 0
                      : ((mean - baselineMean) / baselineMean) * 100;
                  return (
                    <tr key={entry.name + idx}>
                      <td>{entry.name}</td>
                      <td>{mean.toFixed(1)}</td>
                      <td>
                        [{entry.result.summary.throughput.ci95Low.toFixed(1)},{' '}
                        {entry.result.summary.throughput.ci95High.toFixed(1)}]
                      </td>
                      <td>{idx === 0 ? '—' : `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {result && (
        <div className="dt-exp-results">
          <div className="dt-kpi-grid">
            <div className="dt-kpi-card">
              <span className="dt-kpi-label">Throughput (95% CI)</span>
              <strong className="dt-kpi-value">{result.summary.throughput.mean.toFixed(1)}</strong>
              <span className="dt-kpi-sub">
                [{result.summary.throughput.ci95Low.toFixed(1)}, {result.summary.throughput.ci95High.toFixed(1)}]
              </span>
            </div>
            <div className="dt-kpi-card">
              <span className="dt-kpi-label">OEE (95% CI)</span>
              <strong className="dt-kpi-value">{(result.summary.oee.mean * 100).toFixed(1)}%</strong>
              <span className="dt-kpi-sub">
                [{(result.summary.oee.ci95Low * 100).toFixed(1)}%, {(result.summary.oee.ci95High * 100).toFixed(1)}%]
              </span>
            </div>
            <div className="dt-kpi-card">
              <span className="dt-kpi-label">Lead Time (95% CI)</span>
              <strong className="dt-kpi-value">{result.summary.meanLeadTime.mean.toFixed(2)}s</strong>
              <span className="dt-kpi-sub">
                [{result.summary.meanLeadTime.ci95Low.toFixed(2)}s, {result.summary.meanLeadTime.ci95High.toFixed(2)}s]
              </span>
            </div>
          </div>

          <div className="dt-table-wrap">
            <table className="dt-table">
              <thead>
                <tr>
                  <th>Rep</th>
                  <th>Seed</th>
                  <th>Throughput</th>
                  <th>OEE</th>
                  <th>Lead Time</th>
                </tr>
              </thead>
              <tbody>
                {result.replications.map((rep) => (
                  <tr key={rep.index}>
                    <td>{rep.index + 1}</td>
                    <td>{rep.seed}</td>
                    <td>{rep.throughput}</td>
                    <td>{(rep.oee * 100).toFixed(1)}%</td>
                    <td>{rep.meanLeadTime.toFixed(2)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
