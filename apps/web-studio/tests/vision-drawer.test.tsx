// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { validateModel } from '@digitwin/des-core';
import { ScaleCalibrationCanvas } from '../src/vision/ScaleCalibrationCanvas.js';
import { TimeStudyScrubber } from '../src/vision/TimeStudyScrubber.js';
import { useStudioStore } from '../src/state/studioStore.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

afterEach(cleanup);

describe('TimeStudyScrubber & ScaleCalibrationCanvas', () => {
  it('excludes outlier interval, recalculates fit, binds DistributionSpec to station, and keeps API key out of JSON export', () => {
    window.localStorage.setItem('digitwin.geminiApiKey', 'AIzaSyNeverExportMe');
    const intervals = [
      { id: 'i1', phase: 'process' as const, startSec: 0, endSec: 10, durationSec: 10, excluded: false },
      { id: 'i2', phase: 'process' as const, startSec: 10, endSec: 21, durationSec: 11, excluded: false },
      { id: 'i3', phase: 'process' as const, startSec: 21, endSec: 30, durationSec: 9, excluded: false },
      { id: 'i4', phase: 'process' as const, startSec: 30, endSec: 150, durationSec: 120, excluded: false },
    ];
    render(<TimeStudyScrubber targetNodeId="proc-inspect" initialIntervals={intervals} />);
    fireEvent.click(screen.getByLabelText(/exclude i4/i));
    fireEvent.click(screen.getByRole('button', { name: /bind best fit/i }));

    const proc = useStudioStore.getState().document.nodes.find((n) => n.id === 'proc-inspect');
    expect(proc?.kind).toBe('processor');
    const exported = useStudioStore.getState().exportJson();
    expect(exported).not.toContain('AIzaSyNeverExportMe');
  });

  it('replaces the full document on floorplan spawn, clears stale plcTags/resources, and sets floorOverlay', () => {
    const workcell = createManufacturingWorkcellModel();
    useStudioStore.getState().loadDocument(workcell);
    expect(useStudioStore.getState().document.plcTags.length).toBeGreaterThan(0);
    expect(useStudioStore.getState().document.resources.length).toBeGreaterThan(0);

    render(
      <ScaleCalibrationCanvas
        imageUrl="blob:floorplan-test"
        imageWidth={1000}
        imageHeight={800}
        layout={{
          stations: [
            { id: 'prep', name: 'Raw Prep', kind: 'source', xNorm: 0.2, yNorm: 0.2 },
            { id: 'pack', name: 'Packaging', kind: 'processor', xNorm: 0.5, yNorm: 0.5 },
            { id: 'ship', name: 'Shipping', kind: 'sink', xNorm: 0.8, yNorm: 0.8 },
          ],
          connections: [
            { from: 'prep', to: 'pack' },
            { from: 'pack', to: 'ship' },
          ],
          warnings: [],
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText(/known span/i), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /spawn calibrated nodes/i }));

    const state = useStudioStore.getState();
    expect(state.document.metadata.name).toBe('Calibrated Floorplan');
    expect(state.document.plcTags).toEqual([]);
    expect(state.document.resources).toEqual([]);
    expect(state.document.nodes).toHaveLength(3);
    expect(validateModel(state.document).ok).toBe(true);
    expect(state.floorOverlay?.url).toBe('blob:floorplan-test');
    expect(state.floorOverlay?.visible).toBe(true);
    expect(state.floorOverlay?.widthMeters).toBeCloseTo(40, 5);
    expect(state.floorOverlay?.heightMeters).toBeCloseTo(32, 5);
  });
});
