import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import { SeededRng } from '../src/rng.js';
import type { SimModelDocument } from '../src/schema.js';
import { executeFlexScript, validateFlexScript } from '../src/scriptEngine.js';
import { validateModel } from '../src/validator.js';

describe('FlexScript engine & deep Process Flow activities', () => {
  it('validates, caches, interprets FlexScript expressions, tables, params, and step limits', () => {
    expect(validateFlexScript('let x = 2 + 3 * 4; return x;').ok).toBe(true);
    expect(validateFlexScript('if ( {').ok).toBe(false);

    const logs: string[] = [];
    const params: Record<string, string | number | boolean> = { mult: 2 };
    const ctx = {
      item: { id: 10, type: 'SKU-A', age: 4.5, labels: {} as Record<string, string | number | boolean> },
      sim: { time: 100, wip: 5, throughput: 20 },
      station: { id: 'proc-1', name: 'Packer', wip: 1, state: 'processing' as const, throughput: 12 },
      parameters: params,
      tables: [
        {
          id: 't1',
          name: 'Rates',
          columns: ['sku', 'cycle', 'rush'],
          rows: [
            ['SKU-A', 6, false],
            ['SKU-B', 11, true],
          ],
        },
      ],
      rng: new SeededRng(42),
      onLog: (m: string) => logs.push(m),
    };

    const res = executeFlexScript(
      `
      let base = lookup("Rates", "sku", item.type, "cycle");
      item.priority = table("Rates", 1, "rush") ? 1 : 2;
      setParam("computed", base * param("mult"));
      if (item.priority == 1) {
        log("Picked " + item.type + " base=" + base);
      }
      routeTo("sink-fast");
      return param("computed");
      `,
      ctx,
    );

    expect(res.value).toBe(12);
    expect(ctx.item.labels.priority).toBe(1);
    expect(params.computed).toBe(12);
    expect(res.routeToNodeId).toBe('sink-fast');
    expect(logs).toEqual(['Picked SKU-A base=6']);

    expect(() =>
      executeFlexScript(
        'if (true) { let a = 1; ' + 'a += 1; '.repeat(2100) + '}',
        ctx,
      ),
    ).toThrow(/step limit/i);
  });

  it('executes OnCreation, OnEntry, processTimeExpr, OnProcessFinish, and OnExit dynamic routing in SimEngine', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Scripted Triggers', units: 'meters', seed: 9 },
      tables: [
        {
          id: 't-cycle',
          name: 'CycleTable',
          columns: ['sku', 'sec'],
          rows: [
            ['FAST', 4],
            ['SLOW', 9],
          ],
        },
      ],
      parameters: {
        finished: 0,
        fastCount: 0,
      },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 5 },
          maxEntities: 4,
          skuMix: [
            { entityType: 'FAST', weight: 1 },
            { entityType: 'SLOW', weight: 1 },
          ],
          triggers: {
            onCreation: 'item.inspected = false;',
          },
          pose: { position: [-4, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'proc',
          name: 'Adaptive Station',
          kind: 'processor',
          processTime: { type: 'constant', value: 1 },
          processTimeExpr: 'lookup("CycleTable", "sku", item.type, "sec")',
          triggers: {
            onEntry: 'item.enteredAt = sim.time;',
            onProcessFinish: 'item.inspected = true; setParam("finished", param("finished") + 1);',
            onExit: 'if (item.type == "FAST") { setParam("fastCount", param("fastCount") + 1); routeTo("sink-fast"); } else { sendToPort(1); }',
          },
          pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink-fast',
          name: 'Fast Sink',
          kind: 'sink',
          pose: { position: [4, 0, -2], rotation: [0, 0, 0] },
        },
        {
          id: 'sink-slow',
          name: 'Slow Sink',
          kind: 'sink',
          pose: { position: [4, 0, 2], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'proc', kind: 'material' },
        { id: 'e2', from: 'proc', to: 'sink-fast', kind: 'material' },
        { id: 'e3', from: 'proc', to: 'sink-slow', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    engine.runUntil(100);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(4);
    expect(kpi.parameters?.finished).toBe(4);
    expect((kpi.stations['sink-fast']?.throughputCount ?? 0)).toBe(kpi.parameters?.fastCount);
    expect((kpi.stations['sink-fast']?.throughputCount ?? 0) + (kpi.stations['sink-slow']?.throughputCount ?? 0)).toBe(4);
  });

  it('runs AssignLabels -> Decide (condition & byLabel) -> CustomCode -> Delay rework loop -> PushToList -> PullFromList', () => {
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Deep Process Flow', units: 'meters', seed: 12 },
      parameters: { reworked: 0 },
      nodes: [
        {
          id: 'src',
          name: 'Source',
          kind: 'source',
          interarrival: { type: 'constant', value: 2 },
          maxEntities: 6,
          entityType: 'Widget',
          pose: { position: [-6, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'tagger',
          name: 'Stamp Labels',
          kind: 'logic',
          logicType: 'AssignLabels',
          labelAssignments: [
            { key: 'failOnce', expr: 'item.id % 2 == 0' },
          ],
          pose: { position: [-4, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'decide',
          name: 'QA Gate',
          kind: 'logic',
          logicType: 'Decide',
          decideMode: 'condition',
          conditionExpr: 'item.failOnce == true',
          pose: { position: [-2, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'fix',
          name: 'Fix Code',
          kind: 'logic',
          logicType: 'CustomCode',
          code: 'item.failOnce = false; setParam("reworked", param("reworked") + 1); log("Fixed #" + item.id);',
          pose: { position: [-2, 0, 2], rotation: [0, 0, 0] },
        },
        {
          id: 'wait',
          name: 'Rework Delay',
          kind: 'logic',
          logicType: 'Delay',
          delay: { type: 'constant', value: 3 },
          pose: { position: [-4, 0, 2], rotation: [0, 0, 0] },
        },
        {
          id: 'push',
          name: 'Push Ready',
          kind: 'logic',
          logicType: 'PushToList',
          listName: 'ReadyItems',
          pose: { position: [1, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'pull',
          name: 'Pull Ready',
          kind: 'logic',
          logicType: 'PullFromList',
          listName: 'ReadyItems',
          pullQuery: 'item.failOnce == false',
          pose: { position: [3, 0, 0], rotation: [0, 0, 0] },
        },
        {
          id: 'sink',
          name: 'Done',
          kind: 'sink',
          pose: { position: [6, 0, 0], rotation: [0, 0, 0] },
        },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'tagger', kind: 'material' },
        { id: 'e2', from: 'tagger', to: 'decide', kind: 'logic' },
        { id: 'e3', from: 'decide', to: 'fix', kind: 'logic' },
        { id: 'e4', from: 'decide', to: 'push', kind: 'logic' },
        { id: 'e5', from: 'fix', to: 'wait', kind: 'logic' },
        { id: 'e6', from: 'wait', to: 'decide', kind: 'logic' },
        { id: 'e7', from: 'push', to: 'pull', kind: 'logic' },
        { id: 'e8', from: 'pull', to: 'sink', kind: 'logic' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };

    expect(validateModel(doc).ok).toBe(true);
    const engine = new SimEngine(doc);
    engine.runUntil(40);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(6);
    expect(kpi.totalWip).toBe(0);
    expect(kpi.parameters?.reworked).toBe(3);
    expect(kpi.lists?.ReadyItems).toBe(0);
    expect(kpi.scriptLogs?.length).toBe(3);
  });
});
