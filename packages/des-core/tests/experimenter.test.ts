import { describe, expect, it } from 'vitest';
import { runExperiment, type ExperimentConfig, type SimModelDocument } from '../src/index.js';

const pose = { position: [0, 0, 0], rotation: [0, 0, 0] } satisfies SimModelDocument['nodes'][number]['pose'];
const doc: SimModelDocument = {
  schemaVersion: '1.0.0',
  metadata: { name: 'Experiment', units: 'meters', seed: 1 },
  nodes: [
    { id: 'src', name: 'Source', kind: 'source', interarrival: { type: 'exponential', rate: 0.5 }, pose },
    { id: 'p', name: 'Processor', kind: 'processor', processTime: { type: 'exponential', rate: 1 }, pose },
    { id: 's', name: 'Sink', kind: 'sink', pose },
  ],
  edges: [
    { id: 'e1', from: 'src', to: 'p', kind: 'material' },
    { id: 'e2', from: 'p', to: 's', kind: 'material' },
  ],
  resources: [],
  plcTags: [],
  experiments: [],
};
const config: ExperimentConfig = {
  id: 'e1', name: 'Experiment', replications: 1, warmupDuration: 100, runDuration: 500, baseSeed: 10,
};

describe('runExperiment', () => {
  it('sets zero sample deviation and a point interval for a single replication', () => {
    const result = runExperiment(doc, config);
    expect(result.configId).toBe('e1');
    for (const summary of Object.values(result.summary)) {
      expect(Number.isFinite(summary.mean)).toBe(true);
      expect(summary).toEqual({ mean: summary.mean, stdDev: 0, ci95Low: summary.mean, ci95High: summary.mean });
    }
  });

  it('computes a 95% Student-t interval across ten independently seeded replications', () => {
    const multiConfig = { ...config, replications: 10, warmupDuration: 200, runDuration: 2000 };
    const result = runExperiment(doc, multiConfig);
    expect(result.replications).toHaveLength(10);
    expect(result.replications.slice(0, 2).map(({ index, seed }) => ({ index, seed }))).toEqual([
      { index: 0, seed: 10 },
      { index: 1, seed: 10017 },
    ]);
    const { mean, stdDev, ci95Low, ci95High } = result.summary.throughput;
    expect(stdDev).toBeGreaterThan(0);
    const expectedHalfWidth = 2.262157163 * stdDev / Math.sqrt(10);
    expect(mean - ci95Low).toBeCloseTo(expectedHalfWidth);
    expect(ci95High - mean).toBeCloseTo(expectedHalfWidth);
    expect(runExperiment(doc, multiConfig)).toEqual(result);
  });

  it('reports only post-warmup departures and station processing time', () => {
    const fixedDoc: SimModelDocument = {
      ...doc,
      nodes: [
        { id: 'src', name: 'Source', kind: 'source', interarrival: { type: 'constant', value: 4 }, pose },
        { id: 'p', name: 'Processor', kind: 'processor', processTime: { type: 'constant', value: 1 }, pose },
        { id: 's', name: 'Sink', kind: 'sink', pose },
      ],
    };
    const result = runExperiment(fixedDoc, { ...config, warmupDuration: 5, runDuration: 9 });
    expect(result.replications).toEqual([
      { index: 0, seed: 10, throughput: 1, oee: 1 / 12, meanLeadTime: 1 },
    ]);
    const withoutDepartures = runExperiment(fixedDoc, { ...config, warmupDuration: 5, runDuration: 8 });
    expect(withoutDepartures.replications[0]).toMatchObject({ throughput: 0, meanLeadTime: 0 });
  });

  it.each([0, 1.5, NaN])('rejects an invalid replication count of %s', replications => {
    expect(() => runExperiment(doc, { ...config, replications })).toThrow(/replications/i);
  });

  it.each([-1, 500, 501, NaN])('rejects a warmup duration of %s for a 500-second run', warmupDuration => {
    expect(() => runExperiment(doc, { ...config, warmupDuration })).toThrow(/warmup/i);
  });
});
