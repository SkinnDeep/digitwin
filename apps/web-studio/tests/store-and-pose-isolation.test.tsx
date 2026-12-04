// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PoseBufferStore } from '../src/state/poseBufferStore.js';
import { useStudioStore } from '../src/state/studioStore.js';

afterEach(cleanup);

describe('PoseBufferStore and StudioStore isolation', () => {
  it('keeps pose updates out of React and retains the latest frame', () => {
    const poseStore = new PoseBufferStore();
    let renders = 0;
    function Probe() {
      renders++;
      const { document } = useStudioStore();
      return <span>{document.metadata.name}</span>;
    }

    render(<Probe />);
    expect(renders).toBe(1);
    const buffer = new Float32Array(16);
    act(() => {
      for (let index = 0; index < 60; index++) {
        poseStore.updateFrame(index / 60, buffer);
      }
    });

    expect(renders).toBe(1);
    const frame = poseStore.getLatest();
    expect(frame).toEqual({ simTime: 59 / 60, buffer, count: 2 });
    expect(frame.buffer).toBe(buffer);
  });

  it('round-trips a model document through JSON', () => {
    const { document, exportJson, importJson } = useStudioStore.getState();
    importJson(exportJson());
    expect(useStudioStore.getState().document).toEqual(document);
  });

  it('leaves the current document in place when imported JSON is invalid', () => {
    const { document, importJson } = useStudioStore.getState();
    expect(() => importJson('{"schemaVersion":"0.0.0"}')).toThrow(/schemaVersion/);
    expect(useStudioStore.getState().document).toBe(document);
  });
});

it('requests a viewport refit on model replacement while ordinary edits retain the camera', () => {
  const { document, loadDocument, importJson } = useStudioStore.getState();
  const revision = useStudioStore.getState().documentLoadRevision;
  loadDocument(document);
  expect(useStudioStore.getState().documentLoadRevision).toBe(revision + 1);
  useStudioStore.getState().setSelectedNode(document.nodes[0]!.id);
  useStudioStore.setState({ document: { ...document, nodes: [...document.nodes] } });
  expect(useStudioStore.getState().documentLoadRevision).toBe(revision + 1);
  importJson(JSON.stringify(document));
  expect(useStudioStore.getState().documentLoadRevision).toBe(revision + 2);
});
