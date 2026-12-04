import type { ExperimentResult, KpiSnapshot } from '@digitwin/des-core';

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

/** Triggers a browser download for a CSV string. */
export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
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
