import { describe, expect, it } from 'vitest';
import { SimEngine, validateModel } from '@digitwin/des-core';
import { useStudioStore } from '../src/state/studioStore.js';
import { MODEL_TEMPLATES } from '../src/templates/modelLibrary.js';

describe('MODEL_TEMPLATES & studioStore undo/redo/KPI history', () => {
  it('validates all templates and produces non-zero throughput over an 8h shift', () => {
    expect(MODEL_TEMPLATES.length).toBeGreaterThanOrEqual(7);
    for (const template of MODEL_TEMPLATES) {
      const doc = template.create();
      const validation = validateModel(doc);
      expect(validation.ok).toBe(true);
      const engine = new SimEngine(doc);
      engine.runUntil(28_800);
      const kpi = engine.getKpiSnapshot();
      expect(kpi.totalThroughput).toBeGreaterThan(0);
      if (template.id === 'agv-warehouse') {
        expect(engine.getTransporters().length).toBeGreaterThan(0);
        expect(engine.getEventTrace().length).toBeGreaterThan(0);
      }
      if (template.id === 'ecommerce-sortation') {
        expect(kpi.financials).toBeDefined();
        expect(kpi.financials!.totalRevenue).toBeGreaterThan(0);
        expect(kpi.skuStats?.['SKU-EXPRESS']?.count ?? 0).toBeGreaterThan(0);
        expect(kpi.resources?.['agv-sort-fleet']?.distanceMeters ?? 0).toBeGreaterThan(0);
      }
      if (template.id === 'smart-qa-kanban') {
        expect(Number(kpi.parameters?.TotalReworked ?? 0)).toBeGreaterThan(0);
        expect(Number(kpi.parameters?.InspectedCount ?? 0)).toBeGreaterThan(0);
        expect((kpi.scriptLogs?.length ?? 0)).toBeGreaterThan(0);
      }
    }
  });

  it('supports undo/redo across editDocument and clears KPI history on resetKpi', () => {
    const initial = MODEL_TEMPLATES[0]!.create();
    useStudioStore.getState().loadDocument(initial);
    expect(useStudioStore.getState().past).toHaveLength(0);

    useStudioStore.getState().editDocument((doc) => ({
      ...doc,
      metadata: { ...doc.metadata, name: 'Edited Workcell' },
    }));
    expect(useStudioStore.getState().document.metadata.name).toBe('Edited Workcell');
    expect(useStudioStore.getState().past).toHaveLength(1);

    useStudioStore.getState().undo();
    expect(useStudioStore.getState().document.metadata.name).toBe(initial.metadata.name);
    expect(useStudioStore.getState().future).toHaveLength(1);

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().document.metadata.name).toBe('Edited Workcell');

    const engine = new SimEngine(initial);
    engine.runUntil(100);
    useStudioStore.getState().applyKpiSnapshot(engine.getKpiSnapshot());
    expect(useStudioStore.getState().kpiHistory).toHaveLength(1);

    useStudioStore.getState().resetKpi();
    expect(useStudioStore.getState().kpiSnapshot).toBeNull();
    expect(useStudioStore.getState().kpiHistory).toHaveLength(0);
  });
});
