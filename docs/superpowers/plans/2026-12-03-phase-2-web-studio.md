# Phase 2: Web Studio MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the zero-install browser 3D + 2D simulation studio (`@digitwin/web-studio`) featuring the 6-station manufacturing workcell showcase, live OEE/bottleneck dashboards, client-side STEP CAD import, and automated GitHub Pages deployment to `https://skinndeep.github.io/digitwin/`.

**Architecture:** `apps/web-studio` consumes `@digitwin/des-core` inside a dedicated Vite Web Worker (`sim.worker.ts`). High-frequency 60 Hz entity transforms stream into a non-React mutable `PoseBufferStore` read inside R3F `useFrame` to update `<InstancedMesh>` matrices without triggering React re-renders, while 10 Hz `KpiSnapshot` messages update Zustand for dashboards and 3D bottleneck heatmaps.

**Tech Stack:** Vite, React 19, TypeScript, React Three Fiber, Three.js, `@react-three/drei`, `@xyflow/react`, Zustand, Recharts, `occt-import-js`, Playwright, GitHub Actions

**Spec:** `docs/superpowers/specs/2026-12-03-digitwin-design.md`

## Global Constraints

- Never modify any file outside `C:\Users\funny\Documents\Codex\2026-12-03\digitwin` (never touch StatCraft).
- Vite `base` MUST be `'/digitwin/'` so GitHub Pages assets, Web Workers, and WASM files resolve under `https://skinndeep.github.io/digitwin/`.
- Zero `setState` inside R3F `useFrame`; zero simulation event logic on the main React thread.
- Keep `occt-import-js` excluded from Vite `optimizeDeps` and executed inside a Web Worker (`cad.worker.ts`).
- Showcase default template MUST be the discrete manufacturing workcell (infeed conveyor + 6-station rotary indexing table + shared articulated robot arm + outfeed conveyor).

## Review Focus

1. React re-render storm if the 60 Hz pose stream enters Zustand state -> pinned by render-count assertion test in Task 1.
2. `occt-import-js` returning `{ success: true, meshes: [{ attributes: { position: { array: [] } } }] }` crashing Three.js `BufferGeometry` (AWS VAMS #1734) -> pinned by zero-vertex & NaN validation test in Task 6.
3. GitHub Pages subpath `/digitwin/` breaking Web Worker or `.wasm` asset resolution -> pinned by Vite build subpath verification in Task 1 & Task 7.
4. Deleting a node in the 2D Process Flow editor leaving dangling edges or orphaned `plcTags` referencing deleted `nodeId` -> pinned by cascade-cleanup test in Task 4.
5. Workpiece count exceeding initial `<InstancedMesh>` capacity (>1,000 items) silently truncating entities -> pinned by dynamic capacity/clamp test in Task 3.

---

## File Structure

- `apps/web-studio/package.json`: Package dependencies (`@digitwin/des-core`, `react`, `three`, `@react-three/fiber`, `@react-three/drei`, `@xyflow/react`, `zustand`, `recharts`, `occt-import-js`, `@playwright/test`).
- `apps/web-studio/vite.config.ts`: `base: '/digitwin/'`, `optimizeDeps: { exclude: ['occt-import-js'] }`, `build.target: 'esnext'`.
- `apps/web-studio/src/state/poseBufferStore.ts`: Mutable non-React `Float32Array` store + subscriber-free read API for `useFrame`.
- `apps/web-studio/src/state/studioStore.ts`: Zustand store for `SimModelDocument`, `KpiSnapshot`, `playState`, `speed`, `selectedNodeId`, and JSON import/export.
- `apps/web-studio/src/workers/sim.worker.ts`: Dedicated Web Worker hosting `SimWorkerHost`.
- `apps/web-studio/src/templates/manufacturingWorkcell.ts`: Default 6-station rotary workcell + articulated robot + conveyors + PLC tags.
- `apps/web-studio/src/three/proceduralPrimitives.ts`: Parametric Three.js generators for conveyor, 6-station rotary table, robot arm, processor, queue, and fence.
- `apps/web-studio/src/three/WorkpieceInstances.tsx`: `<InstancedMesh>` pool updating matrices inside `useFrame`.
- `apps/web-studio/src/three/Viewport3D.tsx`: R3F `<Canvas>`, `OrbitControls`, `TransformControls`, `Grid`, lighting, and bottleneck color tinting.
- `apps/web-studio/src/flow/flowSync.ts`: Pure bidirectional converters `modelToFlowGraph` and `applyFlowChangesToModel`.
- `apps/web-studio/src/flow/ProcessFlowCanvas.tsx`: `@xyflow/react` 2D editor synced with `useStudioStore`.
- `apps/web-studio/src/dashboard/exporters.ts`: Pure RFC-4180 CSV and `.digitwin.json` export formatters.
- `apps/web-studio/src/dashboard/DashboardPanel.tsx`: Recharts OEE, state breakdown, WIP vs. lead time histogram, and CSV export button.
- `apps/web-studio/src/dashboard/ExperimentDrawer.tsx`: N-replication Monte Carlo UI displaying 95% CI table.
- `apps/web-studio/src/cad/stepValidation.ts` & `apps/web-studio/src/workers/cad.worker.ts`: Off-thread `occt-import-js` STEP parser with zero-vertex `FALLBACK_TO_GLB` guard.
- `apps/web-studio/src/App.tsx`: Split 3D/2D/Dashboard workspace layout.
- `apps/web-studio/e2e/workcell.spec.ts`: Playwright verification gate.
- `.github/workflows/deploy-pages.yml`: CI workflow deploying `apps/web-studio/dist` to GitHub Pages.

---

### Task 1: Vite App Shell, Zustand Store & Non-React Pose Buffer

**Files:**
- Create: `apps/web-studio/package.json`, `apps/web-studio/tsconfig.json`, `apps/web-studio/vite.config.ts`, `apps/web-studio/index.html`
- Create: `apps/web-studio/src/state/poseBufferStore.ts`, `apps/web-studio/src/state/studioStore.ts`, `apps/web-studio/src/workers/sim.worker.ts`
- Test: `apps/web-studio/tests/store-and-pose-isolation.test.tsx`

**Interfaces:**
- Consumes: `SimModelDocument`, `KpiSnapshot`, `POSE_STRIDE`, `SimWorkerHost`, `WorkerInboundMessage`, `WorkerOutboundMessage` from `@digitwin/des-core`
- Produces:
  - `export class PoseBufferStore { updateFrame(simTime: number, buffer: Float32Array): void; getLatest(): { simTime: number; buffer: Float32Array; count: number } }`
  - `export const useStudioStore: UseBoundStore<StoreApi<StudioState>>` (with `loadDocument`, `setSelectedNode`, `applyKpiSnapshot`, `setPlayState`, `setSpeed`, `exportJson`)

- [ ] **Step 1: Write the failing test**

```tsx
// apps/web-studio/tests/store-and-pose-isolation.test.tsx
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import { PoseBufferStore } from '../src/state/poseBufferStore.js';
import { useStudioStore } from '../src/state/studioStore.js';

describe('PoseBufferStore & StudioStore isolation', () => {
  it('does not trigger React re-renders on 60Hz PoseBufferStore updates', () => {
    const poseStore = new PoseBufferStore();
    let renders = 0;
    function Probe() {
      renders++;
      const name = useStudioStore((s) => s.document.metadata.name);
      return <span>{name}</span>;
    }
    render(<Probe />);
    expect(renders).toBe(1);
    for (let i = 0; i < 60; i++) {
      poseStore.updateFrame(i * 0.016, new Float32Array(16));
    }
    expect(renders).toBe(1);
    expect(poseStore.getLatest().count).toBe(2);
  });

  it('round-trips SimModelDocument through JSON export/import', () => {
    const json = useStudioStore.getState().exportJson();
    useStudioStore.getState().importJson(json);
    expect(useStudioStore.getState().document.schemaVersion).toBe('1.0.0');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Scaffold `apps/web-studio` package files (`vite.config.ts` with `base: '/digitwin/'`), run `pnpm install`, then run:
`pnpm --filter @digitwin/web-studio test -- store-and-pose-isolation`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `poseBufferStore.ts`, `studioStore.ts`, and `sim.worker.ts`**

`PoseBufferStore` holds plain class fields (`latestBuffer`, `simTime`, `count = Math.floor(buf.length / POSE_STRIDE)`) with zero Zustand/React subscriptions. `useStudioStore` validates JSON imports via `validateModel` before committing to state. `sim.worker.ts` instantiates `SimWorkerHost` and wires `self.onmessage` / `setInterval` ticks.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- store-and-pose-isolation`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio pnpm-lock.yaml
git commit -m "feat(web-studio): scaffold Vite app, Zustand studio store, and non-React pose store"
```

---

### Task 2: 6-Station Manufacturing Workcell Showcase Template

**Files:**
- Create: `apps/web-studio/src/templates/manufacturingWorkcell.ts`
- Modify: `apps/web-studio/src/state/studioStore.ts` (seed default state with showcase template)
- Test: `apps/web-studio/tests/workcell-template.test.ts`

**Interfaces:**
- Consumes: `SimModelDocument`, `validateModel`, `SimEngine` from `@digitwin/des-core`
- Produces:
  - `export function createManufacturingWorkcellModel(): SimModelDocument`

- [ ] **Step 1: Write the failing test**

```ts
// apps/web-studio/tests/workcell-template.test.ts
import { describe, expect, it } from 'vitest';
import { SimEngine, validateModel } from '@digitwin/des-core';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

describe('createManufacturingWorkcellModel', () => {
  it('validates cleanly and runs an 8-hour shift in < 1s with positive throughput', () => {
    const doc = createManufacturingWorkcellModel();
    const validation = validateModel(doc);
    expect(validation.ok).toBe(true);
    expect(doc.nodes.some((n) => n.kind === 'rotaryTable' && n.stations === 6)).toBe(true);
    expect(doc.resources.some((r) => r.id === 'robot-arm-1')).toBe(true);
    expect(doc.plcTags.length).toBeGreaterThanOrEqual(2);

    const t0 = performance.now();
    const engine = new SimEngine(doc);
    engine.runUntil(28_800);
    const elapsedMs = performance.now() - t0;
    const kpi = engine.getKpiSnapshot();

    expect(elapsedMs).toBeLessThan(1000);
    expect(kpi.totalThroughput).toBeGreaterThan(100);
    expect(kpi.oee).toBeGreaterThan(0);
    expect(kpi.oee).toBeLessThanOrEqual(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- workcell-template`
Expected: FAIL.

- [ ] **Step 3: Implement `createManufacturingWorkcellModel`**

Build the default `SimModelDocument` representing: `src-1` (Source) → `conv-infeed` (Conveyor, 4 m) → `rotary-6` (6-station RotaryTable) → `proc-inspect` (Processor sharing `robot-arm-1` `ResourcePool`, with MTBF/MTTR) → `conv-outfeed` (Conveyor, 4 m) → `sink-1` (Sink), plus pre-bound `plcTags` (`ConvInfeed.Photoeye_Exit`, `ConvInfeed.RunCmd`, `Rotary6.IndexReady`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- workcell-template`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio/src/templates/manufacturingWorkcell.ts apps/web-studio/src/state/studioStore.ts apps/web-studio/tests/workcell-template.test.ts
git commit -m "feat(web-studio): add 6-station manufacturing workcell showcase template"
```

---

### Task 3: R3F 3D Viewport, Procedural Primitives & `<InstancedMesh>` Workpiece Pool

**Files:**
- Create: `apps/web-studio/src/three/proceduralPrimitives.ts`, `apps/web-studio/src/three/WorkpieceInstances.tsx`, `apps/web-studio/src/three/Viewport3D.tsx`
- Test: `apps/web-studio/tests/three-primitives-and-instancing.test.ts`

**Interfaces:**
- Consumes: `PoseBufferStore` (`../state/poseBufferStore.js`), `useStudioStore` (`../state/studioStore.js`), `SimNode`, `POSE_STRIDE`, `StationState` (`@digitwin/des-core`)
- Produces:
  - `export function buildProceduralNodeGeometry(node: SimNode): THREE.BufferGeometry`
  - `export function computeBottleneckColor(utilization: number, state: StationState): string`
  - `export function applyPoseBufferToInstancedMesh(mesh: THREE.InstancedMesh, buffer: Float32Array, maxCapacity: number): number`
  - `export const Viewport3D: React.FC<{ poseStore: PoseBufferStore }>`

- [ ] **Step 1: Write the failing test**

```ts
// apps/web-studio/tests/three-primitives-and-instancing.test.ts
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { POSE_STRIDE } from '@digitwin/des-core';
import { applyPoseBufferToInstancedMesh, buildProceduralNodeGeometry, computeBottleneckColor } from '../src/three/proceduralPrimitives.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

describe('proceduralPrimitives & InstancedMesh updater', () => {
  it('builds finite non-empty BufferGeometry for every node in the workcell template', () => {
    const doc = createManufacturingWorkcellModel();
    for (const node of doc.nodes) {
      const geo = buildProceduralNodeGeometry(node);
      expect(geo.getAttribute('position').count).toBeGreaterThan(0);
      geo.computeBoundingBox();
      expect(geo.boundingBox?.isEmpty()).toBe(false);
    }
  });

  it('writes transforms for >1000 entities safely up to mesh capacity without crash', () => {
    const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const mat = new THREE.MeshStandardMaterial();
    const mesh = new THREE.InstancedMesh(geo, mat, 1000);
    const buf = new Float32Array(1200 * POSE_STRIDE);
    buf[1] = 3.5; buf[2] = 0.9; buf[3] = -1.2;
    const rendered = applyPoseBufferToInstancedMesh(mesh, buf, 1000);
    expect(rendered).toBe(1000);
    expect(mesh.count).toBe(1000);
    expect(computeBottleneckColor(0.95, 'blocked')).toMatch(/^#/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- three-primitives-and-instancing`
Expected: FAIL.

- [ ] **Step 3: Implement `proceduralPrimitives.ts`, `WorkpieceInstances.tsx`, and `Viewport3D.tsx`**

Use module-scoped scratch `THREE.Object3D` / `THREE.Matrix4` inside `applyPoseBufferToInstancedMesh` (zero per-frame heap allocations). In `WorkpieceInstances.tsx`, pre-allocate capacity (e.g., 2,000 instances) and grow/clamp cleanly if `entityCount > capacity`. In `Viewport3D.tsx`, configure `<Canvas dpr={[1, 2]} frameloop={isRunning ? 'always' : 'demand'}>`, `OrbitControls`, `TransformControls` updating `node.pose` on drag end, floor `Grid`, and `computeBottleneckColor` heatmap coloring from `KpiSnapshot`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- three-primitives-and-instancing`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio/src/three apps/web-studio/tests/three-primitives-and-instancing.test.ts
git commit -m "feat(web-studio): add R3F 3D viewport, procedural primitives, and InstancedMesh pool"
```

---

### Task 4: Bidirectional 2D Process Flow Editor (`@xyflow/react`)

**Files:**
- Create: `apps/web-studio/src/flow/flowSync.ts`, `apps/web-studio/src/flow/ProcessFlowCanvas.tsx`
- Test: `apps/web-studio/tests/flow-sync.test.ts`

**Interfaces:**
- Consumes: `SimModelDocument`, `SimNode`, `SimEdge` (`@digitwin/des-core`), `useStudioStore` (`../state/studioStore.js`)
- Produces:
  - `export function modelToFlowGraph(doc: SimModelDocument): { nodes: Node[]; edges: Edge[] }`
  - `export function connectFlowEdge(doc: SimModelDocument, from: string, to: string): SimModelDocument`
  - `export function removeFlowNodes(doc: SimModelDocument, nodeIds: string[]): SimModelDocument`
  - `export const ProcessFlowCanvas: React.FC`

- [ ] **Step 1: Write the failing test**

```ts
// apps/web-studio/tests/flow-sync.test.ts
import { describe, expect, it } from 'vitest';
import { connectFlowEdge, modelToFlowGraph, removeFlowNodes } from '../src/flow/flowSync.js';
import { createManufacturingWorkcellModel } from '../src/templates/manufacturingWorkcell.js';

describe('flowSync bidirectional model mapping', () => {
  it('preserves 3D poses across 2D graph round-trip and cascades node deletion to edges and plcTags', () => {
    const doc = createManufacturingWorkcellModel();
    const graph = modelToFlowGraph(doc);
    expect(graph.nodes).toHaveLength(doc.nodes.length);
    expect(graph.edges).toHaveLength(doc.edges.length);

    const added = connectFlowEdge(doc, 'src-1', 'sink-1');
    expect(added.edges.length).toBe(doc.edges.length + 1);

    const removed = removeFlowNodes(added, ['conv-infeed']);
    expect(removed.edges.some((e) => e.from === 'conv-infeed' || e.to === 'conv-infeed')).toBe(false);
    expect(removed.plcTags.some((t) => t.simTarget.nodeId === 'conv-infeed')).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- flow-sync`
Expected: FAIL.

- [ ] **Step 3: Implement `flowSync.ts` and `ProcessFlowCanvas.tsx`**

Project 3D `(x, z)` coordinates to 2D canvas `(x * 120, z * 120)` when nodes lack explicit 2D positions, and preserve `node.pose` on 2D edits. Ensure `removeFlowNodes` strips dangling `edges` and `plcTags` referencing deleted nodes so `validateModel` never breaks. Wire `@xyflow/react` in `ProcessFlowCanvas.tsx` with node palette buttons for `Batch`, `Split`, `AcquireResource`, `ReleaseResource`, and `Decide`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- flow-sync`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio/src/flow apps/web-studio/tests/flow-sync.test.ts
git commit -m "feat(web-studio): add bidirectional React Flow 2D Process Flow editor"
```

---

### Task 5: Live Dashboards (OEE, WIP, Lead Time), Experimenter UI & CSV Export

**Files:**
- Create: `apps/web-studio/src/dashboard/exporters.ts`, `apps/web-studio/src/dashboard/DashboardPanel.tsx`, `apps/web-studio/src/dashboard/ExperimentDrawer.tsx`
- Test: `apps/web-studio/tests/exporters.test.ts`

**Interfaces:**
- Consumes: `KpiSnapshot`, `ExperimentResult`, `runExperiment` (`@digitwin/des-core`), `useStudioStore` (`../state/studioStore.js`)
- Produces:
  - `export function exportKpiToCsv(snapshot: KpiSnapshot, experiment?: ExperimentResult): string`
  - `export function buildLeadTimeHistogram(samples: number[], binCount?: number): Array<{ bin: string; count: number }>`
  - `export const DashboardPanel: React.FC`
  - `export const ExperimentDrawer: React.FC`

- [ ] **Step 1: Write the failing test**

```ts
// apps/web-studio/tests/exporters.test.ts
import { describe, expect, it } from 'vitest';
import { buildLeadTimeHistogram, exportKpiToCsv } from '../src/dashboard/exporters.js';
import type { KpiSnapshot } from '@digitwin/des-core';

describe('dashboard exporters', () => {
  it('formats RFC-4180 CSV cleanly for empty and populated snapshots', () => {
    const empty: KpiSnapshot = { simTime: 0, totalThroughput: 0, totalWip: 0, oee: 0, meanLeadTime: 0, leadTimeSamples: [], stations: {} };
    expect(exportKpiToCsv(empty)).toContain('nodeId,state,utilization,availability,throughputCount,wipCount');

    const pop: KpiSnapshot = {
      simTime: 100,
      totalThroughput: 25,
      totalWip: 3,
      oee: 0.78,
      meanLeadTime: 12.4,
      leadTimeSamples: [10, 12, 15],
      stations: {
        'proc,1': { nodeId: 'proc,1', state: 'processing', stateDurations: { processing: 78, idle: 22, blocked: 0, starved: 0, down: 0, setup: 0 }, utilization: 0.78, availability: 1, throughputCount: 25, wipCount: 1 },
      },
    };
    const csv = exportKpiToCsv(pop);
    expect(csv).toContain('"proc,1",processing,0.7800,1.0000,25,1');
    expect(buildLeadTimeHistogram([1, 2, 3, 4], 2)).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- exporters`
Expected: FAIL.

- [ ] **Step 3: Implement `exporters.ts`, `DashboardPanel.tsx`, and `ExperimentDrawer.tsx`**

Implement RFC-4180 CSV quoting (`"..."` when field contains comma, quote, or newline) and Recharts visualizations (OEE card, stacked station-state bar, lead-time histogram) plus `ExperimentDrawer` running `runExperiment` off-thread or via Worker message.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- exporters`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio/src/dashboard apps/web-studio/tests/exporters.test.ts
git commit -m "feat(web-studio): add live OEE dashboards, Monte Carlo drawer, and CSV export"
```

---

### Task 6: Client-Side STEP CAD Importer (`occt-import-js` Worker + Zero-Vertex Guard)

**Files:**
- Create: `apps/web-studio/src/cad/stepValidation.ts`, `apps/web-studio/src/workers/cad.worker.ts`, `apps/web-studio/src/cad/stepLoader.ts`
- Test: `apps/web-studio/tests/step-validation.test.ts`

**Interfaces:**
- Consumes: `occt-import-js` (inside `cad.worker.ts`)
- Produces:
  - `export class StepImportError extends Error { readonly code: 'PARSE_FAILED' | 'FALLBACK_TO_GLB' }`
  - `export function validateTessellatedMeshes(result: { success: boolean; meshes: Array<{ attributes?: { position?: { array?: ArrayLike<number> } }; index?: { array?: ArrayLike<number> } }> }): void`
  - `export function loadStepFileInWorker(fileBytes: Uint8Array): Promise<TessellatedMeshPayload[]>`

- [ ] **Step 1: Write the failing test**

```ts
// apps/web-studio/tests/step-validation.test.ts
import { describe, expect, it } from 'vitest';
import { StepImportError, validateTessellatedMeshes } from '../src/cad/stepValidation.js';

describe('validateTessellatedMeshes', () => {
  it('throws FALLBACK_TO_GLB on zero-vertex occt-import-js output (AWS VAMS #1734)', () => {
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: new Float32Array(0) } } }] })
    ).toThrow(StepImportError);
    try {
      validateTessellatedMeshes({ success: true, meshes: [] });
    } catch (e) {
      expect((e as StepImportError).code).toBe('FALLBACK_TO_GLB');
    }
  });

  it('rejects NaN vertex coordinates and accepts valid non-empty triangles', () => {
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: [0, Number.NaN, 1] } } }] })
    ).toThrow(StepImportError);
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } } }] })
    ).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- step-validation`
Expected: FAIL.

- [ ] **Step 3: Implement `stepValidation.ts`, `cad.worker.ts`, and `stepLoader.ts`**

Validate non-empty `meshes`, total vertex count `>= 3` (`array.length % 3 === 0`), and all finite coordinates, throwing `StepImportError('FALLBACK_TO_GLB', ...)` with clear user guidance to convert large assemblies to `.glb` when empty/degenerate. Wire `cad.worker.ts` using `occtimportjs()` with `linearDeflection: 0.001` and `angularDeflection: 0.5`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- step-validation`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio/src/cad apps/web-studio/src/workers/cad.worker.ts apps/web-studio/tests/step-validation.test.ts
git commit -m "feat(web-studio): add off-thread STEP CAD loader with zero-vertex validation"
```

---

### Task 7: Studio Shell, GitHub Actions Pages Workflow & Playwright E2E Gate

**Files:**
- Create: `apps/web-studio/src/App.tsx`, `apps/web-studio/src/main.tsx`, `apps/web-studio/e2e/workcell.spec.ts`, `.github/workflows/deploy-pages.yml`

**Interfaces:**
- Consumes: `Viewport3D`, `ProcessFlowCanvas`, `DashboardPanel`, `ExperimentDrawer`, `useStudioStore`, `PoseBufferStore`, `loadStepFileInWorker`
- Produces: Complete deployable `@digitwin/web-studio` SPA and passing GitHub Pages CI pipeline.

- [ ] **Step 1: Write the failing Playwright E2E test**

```ts
// apps/web-studio/e2e/workcell.spec.ts
import { expect, test } from '@playwright/test';

test('6-station workcell runs 8-hour shift at fast-forward in <2s and exports valid CSV', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('kpi-oee')).toBeVisible();
  const t0 = Date.now();
  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 2000 });
  expect(Date.now() - t0).toBeLessThan(2000);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /export csv/i }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
});
```

- [ ] **Step 2: Run E2E test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test:e2e`
Expected: FAIL (UI shell not yet wired).

- [ ] **Step 3: Implement `App.tsx`, `main.tsx`, and `.github/workflows/deploy-pages.yml`**

Assemble the split workspace (toolbar with Play/Pause/Speed/Run 8h Shift/STEP Upload/Export JSON+CSV, 3D Viewport tab + 2D Process Flow tab, and Dashboard/Experiment right rail). Add `.github/workflows/deploy-pages.yml` running `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm --filter @digitwin/des-core test`, `pnpm --filter @digitwin/web-studio build`, and `actions/deploy-pages@v4`.

- [ ] **Step 4: Run full Phase 2 verification gate**

Run: `pnpm --filter @digitwin/web-studio test && pnpm --filter @digitwin/web-studio build && pnpm --filter @digitwin/web-studio test:e2e`
Expected: All Vitest unit tests pass, `dist/` builds cleanly with `/digitwin/` base paths, and Playwright E2E passes in `< 2 s`.

- [ ] **Step 5: Commit**

```bash
git add apps/web-studio .github/workflows/deploy-pages.yml
git commit -m "feat(web-studio): wire studio UI, Playwright E2E gate, and GitHub Pages workflow"
```
