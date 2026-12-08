// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { validateModel } from '@digitwin/des-core';
import { ObjectLibraryPanel } from '../src/editor/ObjectLibraryPanel.js';
import { PropertyInspector } from '../src/editor/PropertyInspector.js';
import { useStudioStore } from '../src/state/studioStore.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

afterEach(cleanup);

describe('ObjectLibraryPanel & PropertyInspector', () => {
  it('spawns a Processor from ObjectLibraryPanel, auto-connects, and edits properties cleanly', () => {
    const base = createManufacturingWorkcellModel();
    useStudioStore.getState().loadDocument(base);
    useStudioStore.getState().setSelectedNode('conv-outfeed');

    render(
      <>
        <ObjectLibraryPanel />
        <PropertyInspector />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /\+ Processor/i }));
    const afterAdd = useStudioStore.getState().document;
    expect(afterAdd.nodes.length).toBe(base.nodes.length + 1);
    const addedNode = afterAdd.nodes.at(-1)!;
    expect(addedNode.kind).toBe('processor');
    expect(afterAdd.edges.some((e) => e.from === 'conv-outfeed' && e.to === addedNode.id)).toBe(true);

    const nameInput = screen.getByLabelText('Station Name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Laser Marker' } });
    expect(useStudioStore.getState().document.nodes.at(-1)?.name).toBe('Laser Marker');

    const valInput = screen.getByLabelText('Value (s)') as HTMLInputElement;
    fireEvent.change(valInput, { target: { value: '8.5' } });
    const updated = useStudioStore.getState().document.nodes.at(-1)!;
    expect(updated.kind === 'processor' && updated.processTime.type === 'constant' ? updated.processTime.value : 0).toBe(8.5);
    expect(validateModel(useStudioStore.getState().document).ok).toBe(true);
  });

  it('adds and updates a ResourcePool when no node is selected', () => {
    const base = createManufacturingWorkcellModel();
    useStudioStore.getState().loadDocument(base);
    useStudioStore.getState().setSelectedNode(null);

    render(<PropertyInspector />);
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Pool/i }));
    const afterPool = useStudioStore.getState().document;
    expect(afterPool.resources.length).toBe(base.resources.length + 1);
    const newPool = afterPool.resources.at(-1)!;

    const capInput = screen.getByLabelText(`Pool capacity ${newPool.id}`);
    fireEvent.change(capInput, { target: { value: '3' } });
    expect(useStudioStore.getState().document.resources.at(-1)?.capacity).toBe(3);
  });
});
