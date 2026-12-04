// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessFlowCanvas } from '../src/flow/ProcessFlowCanvas.js';
import { useStudioStore } from '../src/state/studioStore.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useStudioStore.getState().loadDocument(createManufacturingWorkcellModel());
});

describe('ProcessFlowCanvas', () => {
  it('adds nodes to the shared model and removes a node selected in the studio', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const original = createManufacturingWorkcellModel();
    useStudioStore.getState().loadDocument(original);
    render(<ProcessFlowCanvas />);

    fireEvent.click(screen.getByRole('button', { name: 'Batch' }));
    const added = useStudioStore.getState().document.nodes.at(-1)!;
    expect(added).toMatchObject({ kind: 'logic', logicType: 'Batch' });
    expect(useStudioStore.getState().selectedNodeId).toBe(added.id);

    act(() => useStudioStore.getState().setSelectedNode('conv-infeed'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
    expect(useStudioStore.getState().document.nodes.some(node => node.id === 'conv-infeed')).toBe(false);
  });
});
