# Phase 4: Optional Vision AI Importer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the serverless BYOK Gemini Vision importer (`@digitwin/vision-ai`) converting floorplan photos/sketches into metric-scaled 3D layouts and cell videos into human-verified fitted cycle-time distributions.

**Architecture:** `packages/vision-ai` wraps `@google/genai` behind an injectable `GenAiTransport` so all parsing, metric calibration, timestamp parsing, and MLE/KS distribution fitting run deterministically offline in Vitest. User API keys live exclusively in browser `localStorage` (`digitwin.geminiApiKey`) and never touch any developer backend or exported `.digitwin.json` file.

**Tech Stack:** TypeScript, Vitest, `@google/genai`, `@stdlib/stats-base-dists-*` (Normal/Lognormal/Weibull/Triangular CDFs), React (`apps/web-studio`)

**Spec:** `docs/superpowers/specs/2026-12-03-digitwin-design.md`

## Global Constraints

- Never modify any file outside `C:\Users\funny\Documents\Codex\2026-12-03\digitwin` (never touch StatCraft).
- Zero server-side key storage; API key persists solely in browser `localStorage` under `'digitwin.geminiApiKey'`.
- API key MUST never be serialized into `SimModelDocument` or appear unredacted in thrown errors/logs.
- All Gemini API network interactions sit behind `GenAiTransport` so golden-fixture and distribution tests execute offline.
- Distribution fitter MUST support Normal, Lognormal, Weibull, and Triangular distributions and recover synthetic parameters within 5% error.

## Review Focus

1. Gemini API key accidentally leaking into exported `.digitwin.json` or uncaught error message strings -> pinned by redaction & export isolation tests in Task 1 and Task 5.
2. Non-square image aspect ratios (e.g., 16:9) distorting X vs Z meter scaling during 2-point calibration -> pinned by 16:9 aspect-ratio test in Task 3.
3. Zero-length calibration line (`p1 === p2`) or `realMeters <= 0` producing `Infinity`/`NaN` 3D coordinates -> pinned by calibration validation test in Task 3.
4. Video time-study returning zero/negative durations or extreme outliers crashing `Math.log(x)` in Lognormal/Weibull MLE -> pinned by invalid-interval guard test in Task 4.
5. Malformed, truncated, or markdown-fenced JSON from Gemini crashing layout extraction -> pinned by golden-fixture parser tests in Task 2.

---

## File Structure

- `packages/vision-ai/package.json` & `tsconfig.json` & `vitest.config.ts`: Package setup (`@google/genai`, `@digitwin/des-core`, `@stdlib/stats-base-dists-*`).
- `packages/vision-ai/src/apiKeyStore.ts`: `localStorage` key manager + key redaction utility.
- `packages/vision-ai/src/geminiClient.ts`: `GenAiTransport` interface + default `@google/genai` browser transport (`inlineData` <= 20 MB, Files API upload + poll > 20 MB).
- `packages/vision-ai/src/layoutExtractor.ts`: Structured JSON prompt + `parseAndSanitizeLayoutJson` resilient scene-graph parser.
- `packages/vision-ai/src/scaleCalibration.ts`: `computeMetricScale` and `layoutToSimNodes` generating valid `SimNode[]` + `SimEdge[]`.
- `packages/vision-ai/src/timeStudyFitter.ts`: `MM:SS` / `MM:SS.mmm` interval parser + Normal, Lognormal, Weibull, Triangular parameter fitter ranked by KS statistic.
- `packages/vision-ai/src/index.ts`: Public package exports.
- `apps/web-studio/src/vision/VisionAiDrawer.tsx`, `ScaleCalibrationCanvas.tsx`, `TimeStudyScrubber.tsx`: BYOK settings, 2-point calibration overlay, and interactive outlier scrubber UI.

---

### Task 1: BYOK Gemini Client & `localStorage` Key Manager

**Files:**
- Create: `packages/vision-ai/package.json`, `packages/vision-ai/tsconfig.json`, `packages/vision-ai/vitest.config.ts`
- Create: `packages/vision-ai/src/apiKeyStore.ts`, `packages/vision-ai/src/geminiClient.ts`
- Test: `packages/vision-ai/tests/api-key-and-client.test.ts`

**Interfaces:**
- Consumes: `@google/genai`
- Produces:
  - `export const GEMINI_KEY_STORAGE_KEY = 'digitwin.geminiApiKey'`
  - `export class ApiKeyStore { constructor(storage?: StorageLike); getKey(): string | null; setKey(key: string): void; clearKey(): void; static redact(text: string, key: string | null): string }`
  - `export interface GenAiTransport { generateJson(params: { apiKey: string; model: string; contents: unknown[]; responseSchema: unknown }): Promise<string> }`
  - `export class GeminiVisionClient { constructor(keyStore: ApiKeyStore, transport?: GenAiTransport); requestStructuredJson(contents: unknown[], responseSchema: unknown, model?: string): Promise<string> }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/vision-ai/tests/api-key-and-client.test.ts
import { describe, expect, it } from 'vitest';
import { ApiKeyStore, GEMINI_KEY_STORAGE_KEY } from '../src/apiKeyStore.js';
import { GeminiVisionClient } from '../src/geminiClient.js';

describe('ApiKeyStore & GeminiVisionClient', () => {
  it('stores/clears key under digitwin.geminiApiKey and redacts leaked secrets in errors', async () => {
    const map = new Map<string, string>();
    const store = new ApiKeyStore({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    });
    expect(store.getKey()).toBeNull();
    store.setKey('AIzaSySecretTestKey123');
    expect(map.get(GEMINI_KEY_STORAGE_KEY)).toBe('AIzaSySecretTestKey123');

    const client = new GeminiVisionClient(store, {
      async generateJson() {
        throw new Error('Request failed for key AIzaSySecretTestKey123 (401)');
      },
    });
    await expect(client.requestStructuredJson([], {})).rejects.toThrow(/\[REDACTED\]/);
    await expect(client.requestStructuredJson([], {})).rejects.not.toThrow(/AIzaSySecretTestKey123/);

    store.clearKey();
    await expect(client.requestStructuredJson([], {})).rejects.toThrow(/missing gemini api key/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Scaffold `packages/vision-ai`, run `pnpm install`, then run:
`pnpm --filter @digitwin/vision-ai test -- api-key-and-client`
Expected: FAIL.

- [ ] **Step 3: Implement `apiKeyStore.ts` and `geminiClient.ts`**

`ApiKeyStore.redact` replaces any exact occurrence of the stored key with `'[REDACTED]'`. `GeminiVisionClient` trims and checks `keyStore.getKey()` before invoking `transport.generateJson`, catches transport errors, and rethrows with `ApiKeyStore.redact(err.message, key)`. Default transport instantiates `new GoogleGenAI({ apiKey })` with `responseMimeType: 'application/json'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/vision-ai test -- api-key-and-client`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/vision-ai pnpm-lock.yaml
git commit -m "feat(vision-ai): add localStorage BYOK ApiKeyStore and redacted Gemini client"
```

---

### Task 2: Photo/Floorplan Layout Extractor & Resilient Scene-Graph Parser

**Files:**
- Create: `packages/vision-ai/src/layoutExtractor.ts`
- Test: `packages/vision-ai/tests/layout-extractor.test.ts`

**Interfaces:**
- Consumes: `GeminiVisionClient` (`./geminiClient.js`)
- Produces:
  - `export interface ExtractedStation { id: string; name: string; kind: 'source' | 'queue' | 'processor' | 'conveyor' | 'rotaryTable' | 'sink'; xNorm: number; yNorm: number; rotationDeg?: number }`
  - `export interface ExtractedLayout { stations: ExtractedStation[]; connections: Array<{ from: string; to: string }>; warnings: string[] }`
  - `export function parseAndSanitizeLayoutJson(rawText: string): ExtractedLayout`
  - `export function extractLayoutFromImage(imageBytes: Uint8Array, mimeType: string, client: GeminiVisionClient): Promise<ExtractedLayout>`

- [ ] **Step 1: Write the failing test**

```ts
// packages/vision-ai/tests/layout-extractor.test.ts
import { describe, expect, it } from 'vitest';
import { parseAndSanitizeLayoutJson } from '../src/layoutExtractor.js';

describe('parseAndSanitizeLayoutJson', () => {
  it('strips markdown code fences, clamps [0,1] coords, maps unknown kinds, and drops dangling edges', () => {
    const fenced = '```json\n' + JSON.stringify({
      stations: [
        { id: 's1', name: 'In', kind: 'source', xNorm: -0.2, yNorm: 0.5 },
        { id: 's1', name: 'Dup', kind: 'unknown_robot', xNorm: 1.5, yNorm: 0.4 },
      ],
      connections: [
        { from: 's1', to: 's1_2' },
        { from: 's1', to: 'nonexistent' },
      ],
    }) + '\n```';
    const parsed = parseAndSanitizeLayoutJson(fenced);
    expect(parsed.stations).toHaveLength(2);
    expect(parsed.stations[0].xNorm).toBe(0);
    expect(parsed.stations[1].xNorm).toBe(1);
    expect(parsed.stations[1].kind).toBe('processor'); // safe fallback
    expect(parsed.connections).toEqual([{ from: 's1', to: 's1_2' }]);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it('throws descriptive LayoutParseError on unrecoverable malformed JSON', () => {
    expect(() => parseAndSanitizeLayoutJson('{ "stations": [')).toThrow(/invalid layout json/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/vision-ai test -- layout-extractor`
Expected: FAIL.

- [ ] **Step 3: Implement `layoutExtractor.ts`**

Strip optional ````json ... ```` fences before `JSON.parse`, deduplicate station IDs with deterministic suffixes (`_2`), clamp `xNorm`/`yNorm` to `[0, 1]`, coerce unknown `kind` values to `'processor'` with a warning entry, and drop any connection referencing missing IDs. Define strict `responseSchema` in `extractLayoutFromImage`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/vision-ai test -- layout-extractor`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/vision-ai/src/layoutExtractor.ts packages/vision-ai/tests/layout-extractor.test.ts
git commit -m "feat(vision-ai): add photo layout extractor and resilient JSON sanitizer"
```

---

### Task 3: 2-Point Metric Scale Calibration & `SimModelDocument` Node Spawner

**Files:**
- Create: `packages/vision-ai/src/scaleCalibration.ts`
- Test: `packages/vision-ai/tests/scale-calibration.test.ts`

**Interfaces:**
- Consumes: `ExtractedLayout` (`./layoutExtractor.js`), `SimNode`, `SimEdge` (`@digitwin/des-core`)
- Produces:
  - `export interface NormPoint { x: number; y: number }`
  - `export interface MetricScale { metersPerNormX: number; metersPerNormY: number }`
  - `export function computeMetricScale(p1: NormPoint, p2: NormPoint, realMeters: number, imageWidth: number, imageHeight: number): MetricScale`
  - `export function layoutToSimNodes(layout: ExtractedLayout, scale: MetricScale): { nodes: SimNode[]; edges: SimEdge[] }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/vision-ai/tests/scale-calibration.test.ts
import { describe, expect, it } from 'vitest';
import { computeMetricScale, layoutToSimNodes } from '../src/scaleCalibration.js';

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
      scale
    );
    expect(nodes[1].pose.position[0] - nodes[0].pose.position[0]).toBeCloseTo(4.0, 5);
    expect(edges).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/vision-ai test -- scale-calibration`
Expected: FAIL.

- [ ] **Step 3: Implement `scaleCalibration.ts`**

Convert normalized coordinates into pixel space `(x * imageWidth, y * imageHeight)`, compute Euclidean pixel distance `pxDist`, validate `pxDist > 1e-6`, `realMeters > 0`, and `imageWidth > 0 && imageHeight > 0`, then compute `metersPerPixel = realMeters / pxDist`, `metersPerNormX = metersPerPixel * imageWidth`, and `metersPerNormY = metersPerPixel * imageHeight`. Map image `(0.5, 0.5)` to world origin `(0, 0, 0)` so spawned nodes center cleanly on the 3D floor grid.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/vision-ai test -- scale-calibration`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/vision-ai/src/scaleCalibration.ts packages/vision-ai/tests/scale-calibration.test.ts
git commit -m "feat(vision-ai): add aspect-correct 2-point metric scale calibration"
```

---

### Task 4: Video Time-Study Extractor & Statistical Distribution Fitter

**Files:**
- Modify: `packages/vision-ai/package.json` (add `@stdlib/stats-base-dists-normal-cdf`, `@stdlib/stats-base-dists-lognormal-cdf`, `@stdlib/stats-base-dists-weibull-cdf`, `@stdlib/stats-base-dists-triangular-cdf`)
- Create: `packages/vision-ai/src/timeStudyFitter.ts`
- Test: `packages/vision-ai/tests/time-study-fitter.test.ts`

**Interfaces:**
- Consumes: `DistributionSpec`, `SeededRng`, `sampleDistribution` (`@digitwin/des-core`), `GeminiVisionClient` (`./geminiClient.js`)
- Produces:
  - `export interface TimeStudyInterval { id: string; phase: 'load' | 'process' | 'transfer' | 'delay'; startSec: number; endSec: number; durationSec: number; excluded: boolean }`
  - `export interface FittedDistributionCandidate { spec: DistributionSpec; ksStatistic: number }`
  - `export function parseTimestampToSeconds(ts: string): number`
  - `export function parseTimeStudyResponse(rawJson: string): TimeStudyInterval[]`
  - `export function fitDistributions(samples: number[]): FittedDistributionCandidate[]`
  - `export function extractTimeStudyFromVideo(videoBytes: Uint8Array, mimeType: string, client: GeminiVisionClient, options?: { fps?: number }): Promise<TimeStudyInterval[]>`

- [ ] **Step 1: Write the failing test**

```ts
// packages/vision-ai/tests/time-study-fitter.test.ts
import { describe, expect, it } from 'vitest';
import { sampleDistribution, SeededRng, type DistributionSpec } from '@digitwin/des-core';
import { fitDistributions, parseTimeStudyResponse, parseTimestampToSeconds } from '../src/timeStudyFitter.js';

describe('timeStudyFitter', () => {
  it('parses MM:SS / MM:SS.mmm timestamps and drops invalid non-positive intervals', () => {
    expect(parseTimestampToSeconds('01:12.500')).toBeCloseTo(72.5, 4);
    const items = parseTimeStudyResponse(JSON.stringify({
      intervals: [
        { phase: 'process', start: '00:05', end: '00:15' },
        { phase: 'delay', start: '00:20', end: '00:18' }, // invalid negative
      ],
    }));
    expect(items).toHaveLength(1);
    expect(items[0].durationSec).toBeCloseTo(10, 4);
  });

  it('recovers synthetic Normal, Lognormal, Weibull, and Triangular parameters within 5%', () => {
    const sampleMany = (spec: DistributionSpec, seed: number) => {
      const rng = new SeededRng(seed);
      return Array.from({ length: 1500 }, () => sampleDistribution(spec, rng));
    };

    const normalFit = fitDistributions(sampleMany({ type: 'normal', mean: 20, stdDev: 2.5, min: 1 }, 11))
      .find((c) => c.spec.type === 'normal')!.spec as Extract<DistributionSpec, { type: 'normal' }>;
    expect(Math.abs(normalFit.mean - 20) / 20).toBeLessThan(0.05);
    expect(Math.abs(normalFit.stdDev - 2.5) / 2.5).toBeLessThan(0.05);

    const logFit = fitDistributions(sampleMany({ type: 'lognormal', mu: 2.0, sigma: 0.4 }, 22))
      .find((c) => c.spec.type === 'lognormal')!.spec as Extract<DistributionSpec, { type: 'lognormal' }>;
    expect(Math.abs(logFit.mu - 2.0) / 2.0).toBeLessThan(0.05);
    expect(Math.abs(logFit.sigma - 0.4) / 0.4).toBeLessThan(0.05);

    const weibFit = fitDistributions(sampleMany({ type: 'weibull', shape: 2.5, scale: 12 }, 33))
      .find((c) => c.spec.type === 'weibull')!.spec as Extract<DistributionSpec, { type: 'weibull' }>;
    expect(Math.abs(weibFit.shape - 2.5) / 2.5).toBeLessThan(0.05);
    expect(Math.abs(weibFit.scale - 12) / 12).toBeLessThan(0.05);

    const triFit = fitDistributions(sampleMany({ type: 'triangular', min: 5, mode: 10, max: 20 }, 44))
      .find((c) => c.spec.type === 'triangular')!.spec as Extract<DistributionSpec, { type: 'triangular' }>;
    expect(Math.abs(triFit.min - 5) / 5).toBeLessThan(0.05);
    expect(Math.abs(triFit.max - 20) / 20).toBeLessThan(0.05);
    expect(Math.abs(triFit.mode - 10) / 10).toBeLessThan(0.05);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/vision-ai test -- time-study-fitter`
Expected: FAIL.

- [ ] **Step 3: Implement `timeStudyFitter.ts`**

Filter strictly positive finite samples (`x > 0`) before `Math.log(x)` in Lognormal and Weibull MLE (solve Weibull shape $k$ via Newton-Raphson on $\frac{\sum x_i^k \ln x_i}{\sum x_i^k} - \frac{1}{k} = \frac{1}{n}\sum \ln x_i$, then scale $\lambda = (\frac{1}{n}\sum x_i^k)^{1/k}$). Fit Triangular via order statistics / method of moments (`mode = 3 * mean - min - max` clamped to `[min, max]`), and rank all 4 candidates ascending by Kolmogorov-Smirnov $D = \sup |F_n(x) - F(x)|$ using `@stdlib/stats-base-dists-*-cdf`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/vision-ai test -- time-study-fitter`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/vision-ai pnpm-lock.yaml
git commit -m "feat(vision-ai): add video time-study parser and KS-ranked MLE distribution fitter"
```

---

### Task 5: Web Studio Vision AI Importer UI (BYOK Drawer, 2-Point Calibration & Outlier Scrubber)

**Files:**
- Create: `packages/vision-ai/src/index.ts`, `apps/web-studio/src/vision/ScaleCalibrationCanvas.tsx`, `apps/web-studio/src/vision/TimeStudyScrubber.tsx`, `apps/web-studio/src/vision/VisionAiDrawer.tsx`
- Modify: `apps/web-studio/package.json` (add `@digitwin/vision-ai`), `apps/web-studio/src/App.tsx`
- Test: `apps/web-studio/tests/vision-drawer.test.tsx`

**Interfaces:**
- Consumes: `ApiKeyStore`, `GeminiVisionClient`, `extractLayoutFromImage`, `computeMetricScale`, `layoutToSimNodes`, `extractTimeStudyFromVideo`, `fitDistributions` (`@digitwin/vision-ai`), `useStudioStore` (`../state/studioStore.js`)
- Produces: `export const VisionAiDrawer: React.FC`

- [ ] **Step 1: Write the failing test**

```tsx
// apps/web-studio/tests/vision-drawer.test.tsx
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- vision-drawer`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/vision-ai/src/index.ts`, `ScaleCalibrationCanvas.tsx`, `TimeStudyScrubber.tsx`, and `VisionAiDrawer.tsx`**

Wire BYOK key input (`type="password"`, persisted only in `localStorage`), photo upload + 2-point metric line overlay spawning editable 3D nodes into `useStudioStore`, and `TimeStudyScrubber` toggling `interval.excluded` to dynamically recompute `fitDistributions` and bind the top-ranked `DistributionSpec` to the selected `processor`/`rotaryTable`/`source`.

- [ ] **Step 4: Run full Phase 4 verification gate**

Run: `pnpm --filter @digitwin/vision-ai test && pnpm --filter @digitwin/web-studio test && pnpm --filter @digitwin/web-studio build`
Expected: PASS across all tests and clean static build.

- [ ] **Step 5: Commit**

```bash
git add packages/vision-ai/src/index.ts apps/web-studio
git commit -m "feat(vision-ai): add BYOK Gemini layout calibration and video time-study scrubber UI"
```
