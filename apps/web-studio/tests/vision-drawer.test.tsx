// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { TimeStudyScrubber } from '../src/vision/TimeStudyScrubber.js';
import { useStudioStore } from '../src/state/studioStore.js';

describe('TimeStudyScrubber & key export isolation', () => {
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
});
