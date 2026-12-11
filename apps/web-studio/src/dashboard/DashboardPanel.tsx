import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { KpiSnapshot } from '@digitwin/des-core';
import { useStudioStore } from '../state/studioStore.js';
import { diagnoseBottlenecks } from './bottleneckAdvisor.js';
import {
  buildLeadTimeHistogram,
  downloadCsvFile,
  downloadHtmlFile,
  exportExecutiveReportHtml,
  exportKpiToCsv,
} from './exporters.js';

const STATE_COLORS = {
  processing: '#2f6f4e',
  idle: '#7a8794',
  blocked: '#c47f17',
  starved: '#b89f48',
  down: '#a63a3a',
  setup: '#436b95',
} as const;

export const DashboardPanel: React.FC = () => {
  const kpiSnapshot = useStudioStore((state) => state.kpiSnapshot);
  const kpiHistory = useStudioStore((state) => state.kpiHistory);
  const documentModel = useStudioStore((state) => state.document);
  const modelName = documentModel.metadata.name;
  const nodes = documentModel.nodes;
  const setSelectedNode = useStudioStore((state) => state.setSelectedNode);

  const nodeNames = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes]);

  const stationStateRows = useMemo(() => {
    if (!kpiSnapshot) return [];
    return Object.values(kpiSnapshot.stations).map((station) => ({
      nodeId: station.nodeId,
      processing: Number(station.stateDurations.processing.toFixed(2)),
      idle: Number(station.stateDurations.idle.toFixed(2)),
      blocked: Number(station.stateDurations.blocked.toFixed(2)),
      starved: Number(station.stateDurations.starved.toFixed(2)),
      down: Number(station.stateDurations.down.toFixed(2)),
      setup: Number(station.stateDurations.setup.toFixed(2)),
    }));
  }, [kpiSnapshot]);

  const bottleneckRows = useMemo(() => {
    if (!kpiSnapshot) return [];
    const total = Math.max(1e-6, kpiSnapshot.simTime);
    return Object.values(kpiSnapshot.stations)
      .map((station) => ({
        ...station,
        name: nodeNames.get(station.nodeId) ?? station.nodeId,
        blockedPct: kpiSnapshot.simTime > 0 ? (station.stateDurations.blocked / total) * 100 : 0,
        downPct: kpiSnapshot.simTime > 0 ? (station.stateDurations.down / total) * 100 : 0,
      }))
      .sort((a, b) => b.utilization - a.utilization);
  }, [kpiSnapshot, nodeNames]);

  const histogramRows = useMemo(
    () => (kpiSnapshot ? buildLeadTimeHistogram(kpiSnapshot.leadTimeSamples, 8) : []),
    [kpiSnapshot],
  );

  const resourceRows = useMemo(
    () => (kpiSnapshot?.resources ? Object.values(kpiSnapshot.resources) : []),
    [kpiSnapshot],
  );

  const skuRows = useMemo(
    () => (kpiSnapshot?.skuStats ? Object.values(kpiSnapshot.skuStats) : []),
    [kpiSnapshot],
  );

  const advisorFindings = useMemo(
    () => (kpiSnapshot ? diagnoseBottlenecks(documentModel, kpiSnapshot) : []),
    [documentModel, kpiSnapshot],
  );

  const emptySnapshot: KpiSnapshot = {
    simTime: 0,
    totalThroughput: 0,
    totalWip: 0,
    oee: 0,
    meanLeadTime: 0,
    leadTimeSamples: [],
    stations: {},
  };
  const activeSnapshot = kpiSnapshot ?? emptySnapshot;

  const slug = modelName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'digitwin';

  const handleExport = () => {
    downloadCsvFile(`${slug}-kpis.csv`, exportKpiToCsv(activeSnapshot));
  };

  const handleExportReport = () => {
    const html = exportExecutiveReportHtml(documentModel, activeSnapshot, advisorFindings);
    downloadHtmlFile(`${slug}-report.html`, html);
  };

  return (
    <section aria-label="Live KPI Dashboard" className="dt-panel dt-dashboard">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Live KPIs</h2>
        <div className="dt-edge-row">
          <button type="button" className="dt-btn" onClick={handleExport}>
            Export CSV
          </button>
          <button type="button" className="dt-btn" onClick={handleExportReport}>
            Export Report
          </button>
        </div>
      </div>

      <div className="dt-kpi-grid">
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">OEE</span>
          <strong className="dt-kpi-value" data-testid="kpi-oee">
            {(activeSnapshot.oee * 100).toFixed(1)}%
          </strong>
        </div>
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Throughput</span>
          <strong className="dt-kpi-value" data-testid="kpi-throughput">
            {activeSnapshot.totalThroughput}
          </strong>
        </div>
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">WIP</span>
          <strong className="dt-kpi-value">{activeSnapshot.totalWip}</strong>
        </div>
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Mean Lead Time</span>
          <strong className="dt-kpi-value">{activeSnapshot.meanLeadTime.toFixed(2)}s</strong>
        </div>
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Sim Time</span>
          <strong className="dt-kpi-value">{activeSnapshot.simTime.toFixed(1)}s</strong>
        </div>
      </div>

      {!kpiSnapshot ? (
        <p className="dt-empty-copy">
          Run or fast-forward the simulation to populate station utilization, bottleneck rankings, and lead-time charts.
        </p>
      ) : (
        <>
          {kpiHistory.length >= 2 && (
            <div className="dt-chart-block">
              <h3 className="dt-chart-title">Throughput &amp; WIP Over Time</h3>
              <div className="dt-chart-box">
                <ResponsiveContainer width="100%" height={140}>
                  <LineChart data={kpiHistory} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#d0d6dc" />
                    <XAxis dataKey="simTime" tick={{ fontSize: 10, fill: '#222b35' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#222b35' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="throughput" stroke="#2c4a6b" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="wip" stroke="#d97706" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="dt-chart-block">
            <h3 className="dt-chart-title">Bottleneck &amp; Station KPIs (click row to select)</h3>
            <div className="dt-table-wrap">
              <table className="dt-table">
                <thead>
                  <tr>
                    <th>Station</th>
                    <th>State</th>
                    <th>Util %</th>
                    <th>Blk %</th>
                    <th>Down %</th>
                    <th>WIP</th>
                    <th>Out</th>
                  </tr>
                </thead>
                <tbody>
                  {bottleneckRows.map((row) => (
                    <tr
                      key={row.nodeId}
                      className="dt-table-clickable"
                      onClick={() => setSelectedNode(row.nodeId)}
                    >
                      <td>{row.name}</td>
                      <td>{row.state}</td>
                      <td>{(row.utilization * 100).toFixed(1)}%</td>
                      <td>{row.blockedPct.toFixed(1)}%</td>
                      <td>{row.downPct.toFixed(1)}%</td>
                      <td>{row.wipCount}</td>
                      <td>{row.throughputCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {activeSnapshot.financials && (
            <div className="dt-chart-block" aria-label="Financials & Sustainability">
              <h3 className="dt-chart-title">Financials &amp; Sustainability</h3>
              <div className="dt-kpi-grid">
                <div className="dt-kpi-card">
                  <span className="dt-kpi-label">Revenue</span>
                  <strong className="dt-kpi-value">${activeSnapshot.financials.totalRevenue.toFixed(0)}</strong>
                </div>
                <div className="dt-kpi-card">
                  <span className="dt-kpi-label">Total Cost</span>
                  <strong className="dt-kpi-value">${activeSnapshot.financials.totalCost.toFixed(0)}</strong>
                </div>
                <div className="dt-kpi-card">
                  <span className="dt-kpi-label">Net Profit</span>
                  <strong className="dt-kpi-value" data-testid="kpi-net-profit">
                    ${activeSnapshot.financials.netProfit.toFixed(0)}
                  </strong>
                </div>
                <div className="dt-kpi-card">
                  <span className="dt-kpi-label">Cost / Unit</span>
                  <strong className="dt-kpi-value">${activeSnapshot.financials.costPerUnit.toFixed(2)}</strong>
                </div>
                <div className="dt-kpi-card">
                  <span className="dt-kpi-label">Energy</span>
                  <strong className="dt-kpi-value">{activeSnapshot.financials.energyKwh.toFixed(1)} kWh</strong>
                </div>
              </div>
            </div>
          )}

          <div className="dt-chart-block" aria-label="Bottleneck Advisor">
            <h3 className="dt-chart-title">Bottleneck Advisor ({advisorFindings.length})</h3>
            {advisorFindings.length === 0 ? (
              <p className="dt-empty-copy">Balanced flow: no saturated stations or blocked queues detected.</p>
            ) : (
              <div className="dt-scenario-list">
                {advisorFindings.map((finding) => (
                  <div
                    key={finding.id}
                    className={finding.targetType === 'station' ? 'dt-edge-row dt-table-clickable' : 'dt-edge-row'}
                    onClick={() => {
                      if (finding.targetType === 'station') setSelectedNode(finding.targetId);
                    }}
                  >
                    <div>
                      <strong>{finding.title}</strong>
                      <div style={{ fontSize: 11 }}>{finding.recommendation}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {skuRows.length > 0 && (
            <div className="dt-chart-block" aria-label="Per-SKU Breakdown">
              <h3 className="dt-chart-title">Per-SKU Breakdown</h3>
              <div className="dt-table-wrap">
                <table className="dt-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Out</th>
                      <th>Share</th>
                      <th>Mean LT</th>
                      <th>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {skuRows.map((sku) => {
                      const share =
                        activeSnapshot.totalThroughput > 0
                          ? (sku.count / activeSnapshot.totalThroughput) * 100
                          : 0;
                      return (
                        <tr key={sku.entityType}>
                          <td>{sku.entityType}</td>
                          <td>{sku.count}</td>
                          <td>{share.toFixed(1)}%</td>
                          <td>{sku.meanLeadTime.toFixed(1)}s</td>
                          <td>${sku.revenue.toFixed(0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {resourceRows.length > 0 && (
            <div className="dt-chart-block">
              <h3 className="dt-chart-title">Resource Pools</h3>
              <div className="dt-table-wrap">
                <table className="dt-table">
                  <thead>
                    <tr>
                      <th>Pool</th>
                      <th>Busy</th>
                      <th>Cap</th>
                      <th>Util %</th>
                      <th>Deliveries</th>
                      <th>Dist (m)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resourceRows.map((pool) => (
                      <tr key={pool.poolId}>
                        <td>{pool.poolId}</td>
                        <td>{pool.busy}</td>
                        <td>{pool.capacity}</td>
                        <td>{(pool.utilization * 100).toFixed(1)}%</td>
                        <td>{pool.deliveries ?? '—'}</td>
                        <td>{pool.distanceMeters !== undefined ? pool.distanceMeters.toFixed(1) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="dt-chart-block">
            <h3 className="dt-chart-title">Station State Durations (s)</h3>
            <div className="dt-chart-box">
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={stationStateRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#d0d6dc" />
                  <XAxis dataKey="nodeId" tick={{ fontSize: 11, fill: '#222b35' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#222b35' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="processing" stackId="state" fill={STATE_COLORS.processing} />
                  <Bar dataKey="idle" stackId="state" fill={STATE_COLORS.idle} />
                  <Bar dataKey="blocked" stackId="state" fill={STATE_COLORS.blocked} />
                  <Bar dataKey="starved" stackId="state" fill={STATE_COLORS.starved} />
                  <Bar dataKey="down" stackId="state" fill={STATE_COLORS.down} />
                  <Bar dataKey="setup" stackId="state" fill={STATE_COLORS.setup} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="dt-chart-block">
            <h3 className="dt-chart-title">Lead Time Distribution (s)</h3>
            {histogramRows.length === 0 ? (
              <p className="dt-empty-copy">No completed parts recorded yet.</p>
            ) : (
              <div className="dt-chart-box">
                <ResponsiveContainer width="100%" height={150}>
                  <BarChart data={histogramRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#d0d6dc" />
                    <XAxis dataKey="bin" tick={{ fontSize: 10, fill: '#222b35' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#222b35' }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2c4a6b" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
