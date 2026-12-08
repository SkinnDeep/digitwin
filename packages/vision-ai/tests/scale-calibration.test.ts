import { describe, expect, it } from 'vitest';
import { SimEngine, validateModel } from '@digitwin/des-core';
import { buildCalibratedDocument, computeMetricScale, layoutToSimNodes } from '../src/scaleCalibration.js';

describe('scaleCalibration', () => {
  it('preserves isotropic world meters across 16:9 images and rejects degenerate lines', () => {
    expect(() => computeMetricScale({ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }, 4, 1600, 900)).toThrow(/non-zero/i);
    expect(() => computeMetricScale({ x: 0, y: 0 }, { x: 0.5, y: 0 }, 0, 1600, 900)).toThrow(/positive/i);

    // 1600x900 image: horizontal span 0.25 (400px) = 4.0m => 16m full width, 9m full height
    const scale = computeMetricScale({ x: 0.1, y: 0.5 }, { x: 0.35, y: 0.5 }, 4.0, 1600, 900);
    expect(scale.metersPerNormX).toBeCloseTo(16.0, 5);
    expect(scale.metersPerNormY).toBeCloseTo(9.0, 5);

    const { nodes, edges } = layoutToSimNodes(
      {
        stations: [
          { id: 'a', name: 'A', kind: 'source', xNorm: 0.5, yNorm: 0.5 },
          { id: 'b', name: 'B', kind: 'sink', xNorm: 0.75, yNorm: 0.5 },
        ],
        connections: [{ from: 'a', to: 'b' }],
        warnings: [],
      },
      scale,
    );
    expect(nodes[1].pose.position[0] - nodes[0].pose.position[0]).toBeCloseTo(4.0, 5);
    expect(edges).toHaveLength(1);
  });

  it('builds a clean validated SimModelDocument with empty plcTags/resources and breaks instantaneous queue cycles', () => {
    const scale = computeMetricScale({ x: 0.1, y: 0.5 }, { x: 0.6, y: 0.5 }, 10, 1000, 800);
    const doc = buildCalibratedDocument(
      {
        stations: [
          { id: 's1', name: 'Raw Prep', kind: 'source', xNorm: 0.2, yNorm: 0.2 },
          { id: 'q1', name: 'Cold Storage', kind: 'queue', xNorm: 0.4, yNorm: 0.4 },
          { id: 'q2', name: 'Staging', kind: 'queue', xNorm: 0.6, yNorm: 0.5 },
          { id: 'r1', name: 'High-Bay Rack', kind: 'rack', xNorm: 0.75, yNorm: 0.65 },
          { id: 'k1', name: 'Shipping', kind: 'sink', xNorm: 0.9, yNorm: 0.8 },
        ],
        connections: [
          { from: 's1', to: 'q1' },
          { from: 'q1', to: 'q2' },
          { from: 'q2', to: 'r1' },
          { from: 'r1', to: 'k1' },
          { from: 'q2', to: 'q1' }, // instantaneous cycle
        ],
        warnings: [],
      },
      scale,
      'Plant Floor',
    );

    expect(doc.plcTags).toEqual([]);
    expect(doc.resources).toEqual([]);
    expect(validateModel(doc).ok).toBe(true);

    const engine = new SimEngine(doc);
    engine.runUntil(600);
    expect(engine.getKpiSnapshot().totalThroughput).toBeGreaterThan(0);
  });
});
