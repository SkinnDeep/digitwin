import { describe, expect, it } from 'vitest';
import {
  buildLeadTimeHistogram,
  exportExecutiveReportHtml,
  exportKpiToCsv,
} from '../src/dashboard/exporters.js';
import { diagnoseBottlenecks } from '../src/dashboard/bottleneckAdvisor.js';
import { createParallelCncShopModel } from '../src/templates/modelLibrary.js';
import type { KpiSnapshot } from '@digitwin/des-core';

describe('dashboard exporters', () => {
  it('formats RFC-4180 CSV cleanly for empty and populated snapshots', () => {
    const empty: KpiSnapshot = {
      simTime: 0,
      totalThroughput: 0,
      totalWip: 0,
      oee: 0,
      meanLeadTime: 0,
      leadTimeSamples: [],
      stations: {},
    };
    expect(exportKpiToCsv(empty)).toContain('nodeId,state,utilization,availability,throughputCount,wipCount');

    const pop: KpiSnapshot = {
      simTime: 100,
      totalThroughput: 25,
      totalWip: 3,
      oee: 0.78,
      meanLeadTime: 12.4,
      leadTimeSamples: [10, 12, 15],
      stations: {
        'proc,1': {
          nodeId: 'proc,1',
          state: 'processing',
          stateDurations: { processing: 78, idle: 22, blocked: 0, starved: 0, down: 0, setup: 0 },
          utilization: 0.78,
          availability: 1,
          throughputCount: 25,
          wipCount: 1,
        },
      },
    };
    const csv = exportKpiToCsv(pop);
    expect(csv).toContain('"proc,1",processing,0.7800,1.0000,25,1');
    expect(buildLeadTimeHistogram([1, 2, 3, 4], 2)).toHaveLength(2);
  });

  it('quotes fields with quotes or newlines and handles flat/empty histograms', () => {
    const quoted: KpiSnapshot = {
      simTime: 50,
      totalThroughput: 5,
      totalWip: 0,
      oee: 0.5,
      meanLeadTime: 4,
      leadTimeSamples: [4, 4, 4],
      stations: {
        'line"A\n1': {
          nodeId: 'line"A\n1',
          state: 'idle',
          stateDurations: { processing: 0, idle: 50, blocked: 0, starved: 0, down: 0, setup: 0 },
          utilization: 0,
          availability: 1,
          throughputCount: 5,
          wipCount: 0,
        },
      },
    };
    expect(exportKpiToCsv(quoted)).toContain('"line""A\n1",idle,0.0000,1.0000,5,0');
    expect(buildLeadTimeHistogram([])).toEqual([]);
    expect(buildLeadTimeHistogram([4, 4, 4], 3)).toEqual([{ bin: '4.0-4.0', count: 3 }]);
  });

  it('diagnoses bottlenecks and renders a safe self-contained HTML executive report', () => {
    const doc = createParallelCncShopModel();
    const kpi: KpiSnapshot = {
      simTime: 3600,
      totalThroughput: 180,
      totalWip: 18,
      oee: 0.72,
      meanLeadTime: 48.2,
      leadTimeSamples: [40, 48, 56],
      stations: {
        'cnc-mill-1': {
          nodeId: 'cnc-mill-1',
          state: 'processing',
          stateDurations: { processing: 3420, idle: 60, blocked: 0, starved: 0, down: 120, setup: 0 },
          utilization: 0.95,
          availability: 0.96,
          throughputCount: 65,
          wipCount: 1,
        },
        'cnc-queue': {
          nodeId: 'cnc-queue',
          state: 'idle',
          stateDurations: { processing: 0, idle: 3600, blocked: 0, starved: 0, down: 0, setup: 0 },
          utilization: 0,
          availability: 1,
          throughputCount: 180,
          wipCount: 18,
        },
      },
      resources: {
        'operator-pool': { poolId: 'operator-pool', capacity: 2, busy: 2, utilization: 0.94 },
      },
      skuStats: {
        Billet: { entityType: 'Billet', count: 180, meanLeadTime: 48.2, revenue: 5400 },
      },
      financials: {
        currency: 'USD',
        totalRevenue: 5400,
        equipmentCost: 420,
        fleetLaborCost: 140,
        holdingCost: 12,
        energyKwh: 32.5,
        energyCost: 4.55,
        totalCost: 576.55,
        netProfit: 4823.45,
        costPerUnit: 3.2,
      },
    };

    const findings = diagnoseBottlenecks(doc, kpi);
    expect(findings.some((f) => f.targetId === 'cnc-mill-1' && f.severity === 'critical')).toBe(true);
    expect(findings.some((f) => f.targetId === 'cnc-queue')).toBe(true);
    expect(findings.some((f) => f.targetId === 'operator-pool' && f.severity === 'critical')).toBe(true);

    const html = exportExecutiveReportHtml(doc, kpi, findings);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Parallel CNC Job Shop');
    expect(html).toContain('Financials');
    expect(html).toContain('$4823.45');
    expect(html).toContain('Billet');
  });
});
