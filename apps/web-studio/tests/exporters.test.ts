import { describe, expect, it } from 'vitest';
import { buildLeadTimeHistogram, exportKpiToCsv } from '../src/dashboard/exporters.js';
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
});
