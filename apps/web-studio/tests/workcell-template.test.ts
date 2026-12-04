import { SimEngine, validateModel } from '@digitwin/des-core';
import { describe, expect, it } from 'vitest';
import { useStudioStore } from '../src/state/studioStore.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

describe('createManufacturingWorkcellModel', () => {
  it('seeds Studio with a valid six-station manufacturing cell', () => {
    const doc = createManufacturingWorkcellModel();
    expect(useStudioStore.getState().document).toEqual(doc);
    expect(validateModel(doc).ok).toBe(true);
    expect(doc.nodes.find((node) => node.id === 'rotary-6')).toMatchObject({
      kind: 'rotaryTable', stations: 6,
    });
    expect(doc.nodes.find((node) => node.id === 'proc-inspect')).toMatchObject({
      kind: 'processor', requiredResource: { poolId: 'robot-arm-1', quantity: 1 },
      reliability: { mtbf: expect.any(Object), mttr: expect.any(Object) },
    });
    expect(doc.edges.map(({ from, to }) => [from, to])).toEqual([
      ['src-1', 'conv-infeed'],
      ['conv-infeed', 'rotary-6'],
      ['rotary-6', 'proc-inspect'],
      ['proc-inspect', 'conv-outfeed'],
      ['conv-outfeed', 'sink-1'],
    ]);
  });

  it('completes an eight-hour shift headlessly in under a second', () => {
    const doc = createManufacturingWorkcellModel();
    const start = performance.now();
    const engine = new SimEngine(doc);
    engine.runUntil(28_800);
    const elapsedMs = performance.now() - start;
    const kpi = engine.getKpiSnapshot();

    expect(elapsedMs).toBeLessThan(1_000);
    expect(kpi.totalThroughput).toBeGreaterThan(100);
    expect(kpi.oee).toBeGreaterThan(0);
    expect(kpi.oee).toBeLessThanOrEqual(1);
  });

  it('binds boolean signals emitted or consumed by the running model', () => {
    const doc = createManufacturingWorkcellModel();
    const source = doc.nodes.find((node) => node.kind === 'source')!;
    source.maxEntities = 1;
    const [photoeye, run, indexReady] = ['ConvInfeed.Photoeye_Exit', 'ConvInfeed.RunCmd', 'Rotary6.IndexReady']
      .map((address) => doc.plcTags.find((tag) => tag.address === address)!);
    expect(photoeye).toMatchObject({ direction: 'input', dataType: 'bool' });
    expect(run).toMatchObject({ direction: 'output', dataType: 'bool' });
    expect(indexReady).toMatchObject({ direction: 'input', dataType: 'bool' });

    const writes = new Map<string, Array<number | boolean>>();
    let runCommand: boolean | undefined = false;
    const engine = new SimEngine(doc, {
      tagBus: {
        readTag: (nodeId, property) =>
          run.simTarget.nodeId === nodeId && run.simTarget.property === property ? runCommand : undefined,
        writeTag: (nodeId, property, value) => {
          const target = JSON.stringify([nodeId, property]);
          const values = writes.get(target) ?? [];
          values.push(value);
          writes.set(target, values);
        },
      },
    });

    const photoeyeKey = JSON.stringify([photoeye.simTarget.nodeId, photoeye.simTarget.property]);
    const indexReadyKey = JSON.stringify([indexReady.simTarget.nodeId, indexReady.simTarget.property]);
    expect(writes.get(photoeyeKey)).toEqual([false]);
    expect(writes.get(indexReadyKey)).toEqual([true]);
    engine.runUntil(60);
    expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
    runCommand = undefined;
    engine.runUntil(180);

    expect(engine.getKpiSnapshot().totalThroughput).toBeGreaterThan(0);
    expect(writes.get(photoeyeKey)).toContain(true);
    expect(writes.get(indexReadyKey)).toEqual([true, false, true]);
  });
});
