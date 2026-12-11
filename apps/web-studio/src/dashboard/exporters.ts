import type { ExperimentResult, KpiSnapshot, SimModelDocument } from '@digitwin/des-core';
import type { BottleneckFinding } from './bottleneckAdvisor.js';

/** Formats a single CSV cell according to RFC-4180. */
function quoteCsvField(value: string | number): string {
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function formatCsvRow(fields: Array<string | number>): string {
  return fields.map(quoteCsvField).join(',');
}

/**
 * Exports a KPI snapshot (and optional Monte Carlo experiment summary) as an RFC-4180 CSV string.
 */
export function exportKpiToCsv(snapshot: KpiSnapshot, experiment?: ExperimentResult): string {
  const lines: string[] = [
    formatCsvRow(['simTime', 'totalThroughput', 'totalWip', 'oee', 'meanLeadTime']),
    formatCsvRow([
      snapshot.simTime.toFixed(2),
      snapshot.totalThroughput,
      snapshot.totalWip,
      snapshot.oee.toFixed(4),
      snapshot.meanLeadTime.toFixed(4),
    ]),
    '',
    formatCsvRow(['nodeId', 'state', 'utilization', 'availability', 'throughputCount', 'wipCount']),
  ];

  for (const station of Object.values(snapshot.stations)) {
    lines.push(
      formatCsvRow([
        station.nodeId,
        station.state,
        station.utilization.toFixed(4),
        station.availability.toFixed(4),
        station.throughputCount,
        station.wipCount,
      ]),
    );
  }

  if (experiment) {
    lines.push('');
    lines.push(formatCsvRow(['experimentConfigId', 'metric', 'mean', 'stdDev', 'ci95Low', 'ci95High']));
    for (const [metric, summary] of Object.entries(experiment.summary)) {
      lines.push(
        formatCsvRow([
          experiment.configId,
          metric,
          summary.mean.toFixed(4),
          summary.stdDev.toFixed(4),
          summary.ci95Low.toFixed(4),
          summary.ci95High.toFixed(4),
        ]),
      );
    }

    lines.push('');
    lines.push(formatCsvRow(['replication', 'seed', 'throughput', 'oee', 'meanLeadTime']));
    for (const rep of experiment.replications) {
      lines.push(
        formatCsvRow([
          rep.index + 1,
          rep.seed,
          rep.throughput,
          rep.oee.toFixed(4),
          rep.meanLeadTime.toFixed(4),
        ]),
      );
    }
  }

  return lines.join('\r\n');
}

/**
 * Buckets lead-time samples into evenly spaced histogram bins.
 */
export function buildLeadTimeHistogram(
  samples: number[],
  binCount = 10,
): Array<{ bin: string; count: number }> {
  const finite = samples.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return [];

  const count = Math.max(1, Math.floor(binCount));
  let min = finite[0];
  let max = finite[0];
  for (const value of finite) {
    if (value < min) min = value;
    if (value > max) max = value;
  }

  if (min === max) {
    return [{ bin: `${min.toFixed(1)}-${max.toFixed(1)}`, count: finite.length }];
  }

  const width = (max - min) / count;
  const bins = Array.from({ length: count }, (_, idx) => {
    const start = min + idx * width;
    const end = idx === count - 1 ? max : min + (idx + 1) * width;
    return {
      bin: `${start.toFixed(1)}-${end.toFixed(1)}`,
      count: 0,
    };
  });

  for (const value of finite) {
    const rawIdx = Math.floor((value - min) / width);
    const clampedIdx = Math.min(count - 1, Math.max(0, rawIdx));
    bins[clampedIdx].count += 1;
  }

  return bins;
}

/** Triggers a browser download for a file blob. */
function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/** Triggers a browser download for a CSV string. */
export function downloadCsvFile(filename: string, csvContent: string): void {
  triggerBlobDownload(filename, csvContent, 'text/csv;charset=utf-8;');
}

/** Triggers a browser download for an executive HTML report. */
export function downloadHtmlFile(filename: string, htmlContent: string): void {
  triggerBlobDownload(filename, htmlContent, 'text/html;charset=utf-8;');
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Generates a print-ready self-contained HTML engineering report for the simulation run.
 */
export function exportExecutiveReportHtml(
  doc: SimModelDocument,
  snapshot: KpiSnapshot,
  findings: ReadonlyArray<BottleneckFinding>,
): string {
  const title = escapeHtml(doc.metadata.name);
  const nodeMap = new Map(doc.nodes.map((n) => [n.id, n.name]));
  const stationRows = Object.values(snapshot.stations)
    .sort((a, b) => b.utilization - a.utilization)
    .map(
      (s) =>
        `<tr><td>${escapeHtml(nodeMap.get(s.nodeId) ?? s.nodeId)}</td><td>${escapeHtml(s.state)}</td><td>${(s.utilization * 100).toFixed(1)}%</td><td>${s.throughputCount}</td><td>${s.wipCount}</td></tr>`,
    )
    .join('');

  const skuEntries = Object.values(snapshot.skuStats ?? {});
  const skuSection =
    skuEntries.length > 0
      ? `<h2>Per-SKU Breakdown</h2><table><thead><tr><th>SKU</th><th>Count</th><th>Mean Lead Time</th><th>Revenue</th></tr></thead><tbody>${skuEntries
          .map(
            (sku) =>
              `<tr><td>${escapeHtml(sku.entityType)}</td><td>${sku.count}</td><td>${sku.meanLeadTime.toFixed(2)}s</td><td>$${sku.revenue.toFixed(2)}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '';

  const fin = snapshot.financials;
  const finSection = fin
    ? `<h2>Financials &amp; Energy</h2><p>Currency: ${escapeHtml(fin.currency)} | Revenue: <strong>$${fin.totalRevenue.toFixed(2)}</strong> | Total Cost: <strong>$${fin.totalCost.toFixed(2)}</strong> | Net Profit: <strong>$${fin.netProfit.toFixed(2)}</strong> | Cost/Unit: <strong>$${fin.costPerUnit.toFixed(2)}</strong> | Energy: <strong>${fin.energyKwh.toFixed(2)} kWh</strong></p>`
    : '';

  const advisorRows =
    findings.length === 0
      ? '<p>No critical saturation or blocking bottlenecks detected.</p>'
      : `<ul>${findings
          .map(
            (f) =>
              `<li><strong>[${escapeHtml(f.severity.toUpperCase())}] ${escapeHtml(f.title)}</strong> — ${escapeHtml(f.recommendation)}</li>`,
          )
          .join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title} — Simulation Report</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 32px; color: #1e293b; }
  h1 { margin: 0 0 6px; font-size: 22px; }
  h2 { margin: 22px 0 8px; font-size: 16px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
  .meta { color: #475569; margin-bottom: 16px; font-size: 13px; }
  .kpis { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; min-width: 120px; }
  .kpi span { display: block; font-size: 11px; color: #64748b; text-transform: uppercase; }
  .kpi strong { font-size: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
  th, td { text-align: left; border-bottom: 1px solid #e2e8f0; padding: 6px 8px; }
  th { background: #f8fafc; }
</style>
</head>
<body>
  <h1>${title} — DigiTwin Studio Report</h1>
  <div class="meta">Sim Time: ${snapshot.simTime.toFixed(1)}s | Nodes: ${doc.nodes.length} | Resource Pools: ${doc.resources.length}</div>
  <div class="kpis">
    <div class="kpi"><span>Throughput</span><strong>${snapshot.totalThroughput}</strong></div>
    <div class="kpi"><span>OEE</span><strong>${(snapshot.oee * 100).toFixed(1)}%</strong></div>
    <div class="kpi"><span>Mean Lead Time</span><strong>${snapshot.meanLeadTime.toFixed(2)}s</strong></div>
    <div class="kpi"><span>Current WIP</span><strong>${snapshot.totalWip}</strong></div>
  </div>
  ${finSection}
  <h2>Bottleneck Advisor (${findings.length})</h2>
  ${advisorRows}
  ${skuSection}
  <h2>Station Performance</h2>
  <table>
    <thead><tr><th>Station</th><th>State</th><th>Utilization</th><th>Throughput</th><th>WIP</th></tr></thead>
    <tbody>${stationRows}</tbody>
  </table>
</body>
</html>`;
}
