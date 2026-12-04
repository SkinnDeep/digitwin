import React, { useEffect, useRef, useState } from 'react';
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

  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const handleRun = async (event: React.FormEvent) => {
    event.preventDefault();
    setRunning(true);
    setError(null);
    const config: ExperimentConfig = {
      id: defaultConfig?.id ?? 'exp-1',
      name: defaultConfig?.name ?? 'Monte Carlo Run',
      replications: Math.max(1, Math.floor(replications)),
      warmupDuration: Math.max(0, warmupDuration),
      runDuration: Math.max(1, runDuration),
      baseSeed: baseSeed >>> 0,
    };

    try {
      const next = await runExperimentInWorker(workerRef, requestIdRef, document, config);
      setResult(next);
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

      {error && (
        <p role="alert" className="dt-error-copy">
          {error}
        </p>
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
