import tQuantile from '@stdlib/stats-base-dists-t-quantile';
import { SimEngine } from './engine.js';
import type { ExperimentConfig, SimModelDocument } from './schema.js';

export interface MetricSummary {
  mean: number;
  stdDev: number;
  ci95Low: number;
  ci95High: number;
}

export interface ExperimentResult {
  configId: string;
  replications: Array<{
    index: number;
    seed: number;
    throughput: number;
    oee: number;
    meanLeadTime: number;
    netProfit?: number;
    costPerUnit?: number;
  }>;
  summary: {
    throughput: MetricSummary;
    oee: MetricSummary;
    meanLeadTime: MetricSummary;
    netProfit?: MetricSummary;
    costPerUnit?: MetricSummary;
  };
}

function summarize(values: number[], criticalValue: number): MetricSummary {
  const n = values.length;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  if (n === 1) return { mean, stdDev: 0, ci95Low: mean, ci95High: mean };

  const squaredDeviations = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const stdDev = Math.sqrt(squaredDeviations / (n - 1));
  const halfWidth = criticalValue * (stdDev / Math.sqrt(n));
  return { mean, stdDev, ci95Low: mean - halfWidth, ci95High: mean + halfWidth };
}

export function runExperiment(doc: SimModelDocument, config: ExperimentConfig): ExperimentResult {
  const { replications, warmupDuration, runDuration } = config;
  if (!Number.isSafeInteger(replications) || replications < 1) {
    throw new RangeError('Experiment replications must be a positive integer');
  }
  if (!Number.isFinite(warmupDuration) || !Number.isFinite(runDuration) ||
      warmupDuration < 0 || warmupDuration >= runDuration) {
    throw new RangeError('Experiment requires finite durations with 0 <= warmupDuration < runDuration');
  }

  const measuredDuration = runDuration - warmupDuration;
  const results: ExperimentResult['replications'] = [];
  for (let index = 0; index < replications; index++) {
    const seed = (config.baseSeed + index * 10007) >>> 0;
    const engine = new SimEngine(doc, { seedOverride: seed });
    engine.runUntil(warmupDuration);
    const baseline = engine.getKpiSnapshot();
    const baselineLeadTime = engine.getLeadTimeTotals();

    engine.runUntil(runDuration);
    const final = engine.getKpiSnapshot();
    const finalLeadTime = engine.getLeadTimeTotals();
    const throughput = final.totalThroughput - baseline.totalThroughput;
    const leadTimeCount = finalLeadTime.count - baselineLeadTime.count;
    const meanLeadTime = leadTimeCount > 0
      ? (finalLeadTime.sum - baselineLeadTime.sum) / leadTimeCount
      : 0;

    // Match the engine's OEE proxy using only processing time accumulated in this interval.
    let utilizationSum = 0;
    for (const node of doc.nodes) {
      const processingTime = final.stations[node.id]!.stateDurations.processing
        - baseline.stations[node.id]!.stateDurations.processing;
      utilizationSum += processingTime / measuredDuration;
    }
    const oee = doc.nodes.length > 0 ? utilizationSum / doc.nodes.length : 0;
    const netProfit = final.financials && baseline.financials
      ? final.financials.netProfit - baseline.financials.netProfit
      : final.financials?.netProfit;
    const costPerUnit = final.financials?.costPerUnit;
    results.push({
      index,
      seed,
      throughput,
      oee,
      meanLeadTime,
      ...(netProfit !== undefined ? { netProfit } : {}),
      ...(costPerUnit !== undefined ? { costPerUnit } : {}),
    });
  }

  const criticalValue = replications > 1 ? tQuantile(0.975, replications - 1) : 0;
  const hasNetProfit = results.every((r) => r.netProfit !== undefined);
  const hasCostPerUnit = results.every((r) => r.costPerUnit !== undefined);
  return {
    configId: config.id,
    replications: results,
    summary: {
      throughput: summarize(results.map(result => result.throughput), criticalValue),
      oee: summarize(results.map(result => result.oee), criticalValue),
      meanLeadTime: summarize(results.map(result => result.meanLeadTime), criticalValue),
      ...(hasNetProfit
        ? { netProfit: summarize(results.map((r) => r.netProfit!), criticalValue) }
        : {}),
      ...(hasCostPerUnit
        ? { costPerUnit: summarize(results.map((r) => r.costPerUnit!), criticalValue) }
        : {}),
    },
  };
}
