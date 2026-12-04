# Phase 1: Headless DES Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bootstrap the `digitwin` pnpm monorepo and deliver the deterministic, Web-Worker-ready headless Discrete-Event Simulation kernel (`@digitwin/des-core`) passing M/M/1 analytical convergence and 95% Student-t CI verification.

**Architecture:** `packages/des-core` isolates all event scheduling, seeded stochastic sampling, material flow, reliability preemption, and telemetry buffering in pure TypeScript with zero React, Three.js, or PLC protocol dependencies. A binary min-heap orders `(timestamp, priority, sequenceId)` deterministically, while a transferable `Float32Array` pose bus (stride = 8) and 10 Hz `KpiSnapshot` emitter prepare the kernel for browser Web Workers.

**Tech Stack:** Node 24, pnpm (Corepack), TypeScript (strict), Vitest, `@stdlib/stats-base-dists-*`

**Spec:** `docs/superpowers/specs/2026-12-03-digitwin-design.md`

## Global Constraints

- Never modify any file outside `C:\Users\funny\Documents\Codex\2026-12-03\digitwin` (never touch StatCraft).
- Zero simulation logic in React state or `useFrame`; `@digitwin/des-core` must have zero React or Three.js dependencies.
- Dual-rate telemetry bus: 60 Hz pose buffer (`Float32Array`, `POSE_STRIDE = 8`: `[entityId, x, y, z, rx, ry, rz, stateCode]`), 10 Hz `KpiSnapshot`, and headless fast-forward mode emitting zero pose frames.
- Deterministic reproducibility: every stochastic draw comes from `SeededRng` (`Mulberry32`), never `Math.random()`.
- Protocol-agnostic PLC boundary: DES nodes interact only through `TagBusHook` (`readTag`/`writeTag`), never importing OPC-UA, Modbus, Web Serial, or CIP libraries.
- Strict TypeScript (`"strict": true`), ES modules, Vitest for unit/integration tests.

## Review Focus

1. `SeededRng.nextFloat()` returning exact `0` or `1` causing `-Infinity` or `Infinity` in Normal/Weibull/Exponential inverse-CDF quantiles -> pinned by open-interval `(0, 1)` bounds test in Task 1 and finite-sample test in Task 2.
2. Zero-delay cycle in `SimModelDocument.edges` (e.g., `Logic -> Logic` loop without delay) hanging the event loop at a constant timestamp -> pinned by cycle detection in Task 3 and loop-guard error in Task 4.
3. Downstream finite `Queue` full causing dropped/duplicated workpieces or negative WIP counters when upstream unblocks -> pinned by blocking/unblocking conservation test in Task 4.
4. MTBF breakdown firing mid-process or across a shift boundary losing remaining process time or double-counting state durations -> pinned by preemption/shift-boundary conservation tests in Task 5.
5. `ExperimentConfig` with `replications === 1` or `warmupDuration >= runDuration` producing `NaN` Student-t CI or invalid statistics -> pinned by edge-case validation tests in Task 7.

---

## File Structure

- `package.json`: Root pnpm workspace scripts (`test`, `typecheck`, `build`).
- `pnpm-workspace.yaml`: Workspace globs (`packages/*`, `apps/*`).
- `tsconfig.base.json`: Shared strict TypeScript compiler options.
- `packages/des-core/package.json`: `@digitwin/des-core` manifest and dependencies (`@stdlib/stats-base-dists-*`).
- `packages/des-core/tsconfig.json`: Package TypeScript config extending `../../tsconfig.base.json`.
- `packages/des-core/vitest.config.ts`: Vitest configuration for Node + Worker tests.
- `packages/des-core/src/heap.ts`: Generic `MinHeap<T>` and deterministic `EventQueue`.
- `packages/des-core/src/rng.ts`: `SeededRng` (`Mulberry32`) with open-interval `(0, 1)` `nextFloat()` and `fork(streamId)`.
- `packages/des-core/src/distributions.ts`: `validateDistribution` and `sampleDistribution` using `@stdlib/stats-base-dists-*`.
- `packages/des-core/src/schema.ts`: Canonical `SimModelDocument`, `SimNode`, `SimEdge`, `ResourcePool`, `PlcTagBinding`, `ExperimentConfig`, `StationState`, `KpiSnapshot`, `POSE_STRIDE`.
- `packages/des-core/src/validator.ts`: `validateModel(doc)` checking schema integrity, endpoints, capacity bounds, and zero-delay cycles.
- `packages/des-core/src/stats.ts`: `StationStatsTracker` for time-weighted state durations, OEE, throughput, WIP, and lead-time tracking.
- `packages/des-core/src/engine.ts`: `SimEngine` (`step`, `runUntil`, `reset`) handling Source, Queue, Processor, Conveyor, RotaryTable, Combiner, Separator, Sink, Logic nodes, ResourcePool, and Reliability.
- `packages/des-core/src/reliability.ts`: `ReliabilityController` for MTBF/MTTR interrupts and shift windows.
- `packages/des-core/src/telemetry.ts`: `PoseBufferWriter`, `KpiAggregator`, and `TagBusHook`.
- `packages/des-core/src/worker.ts`: `SimWorkerHost` and `SimWorkerClient` RPC protocol.
- `packages/des-core/src/experimenter.ts`: `runExperiment` with warm-up discard and 95% Student-t CI.
- `packages/des-core/src/index.ts`: Public package barrel exports.

---

### Task 1: Monorepo Bootstrap, Event Min-Heap & Seeded PRNG

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/des-core/package.json`, `packages/des-core/tsconfig.json`, `packages/des-core/vitest.config.ts`
- Create: `packages/des-core/src/heap.ts`, `packages/des-core/src/rng.ts`
- Test: `packages/des-core/tests/heap-and-rng.test.ts`

**Interfaces:**
- Consumes: None (bootstrap task).
- Produces:
  - `export interface SimEvent<TPayload = unknown> { timestamp: number; priority: number; sequenceId: number; type: string; nodeId: string; payload: TPayload }`
  - `export class EventQueue { push(ev: Omit<SimEvent, 'sequenceId'>): SimEvent; pop(): SimEvent | undefined; peek(): SimEvent | undefined; get size(): number; clear(): void }`
  - `export class SimClock { get now(): number; advanceTo(t: number): void; reset(): void }`
  - `export class SeededRng { constructor(seed: number); nextFloat(): number; nextInt(minInclusive: number, maxExclusive: number): number; fork(streamId: number): SeededRng }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/heap-and-rng.test.ts
import { describe, expect, it } from 'vitest';
import { EventQueue, SimClock } from '../src/heap.js';
import { SeededRng } from '../src/rng.js';

describe('EventQueue & SimClock', () => {
  it('orders events by timestamp, then priority, then sequenceId', () => {
    const q = new EventQueue();
    q.push({ timestamp: 10, priority: 2, type: 'A', nodeId: 'n1', payload: null });
    q.push({ timestamp: 5, priority: 5, type: 'B', nodeId: 'n1', payload: null });
    q.push({ timestamp: 10, priority: 1, type: 'C', nodeId: 'n1', payload: null });
    q.push({ timestamp: 10, priority: 1, type: 'D', nodeId: 'n1', payload: null });
    expect([q.pop()?.type, q.pop()?.type, q.pop()?.type, q.pop()?.type]).toEqual(['B', 'C', 'D', 'A']);
  });

  it('rejects backward SimClock jumps', () => {
    const clock = new SimClock();
    clock.advanceTo(12.5);
    expect(() => clock.advanceTo(12.0)).toThrow(/monotonic/i);
  });
});

describe('SeededRng', () => {
  it('replays bit-identical sequences from the same seed and forks deterministically', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const drawsA = Array.from({ length: 100 }, () => a.nextFloat());
    const drawsB = Array.from({ length: 100 }, () => b.nextFloat());
    expect(drawsA).toEqual(drawsB);
    expect(a.fork(3).nextFloat()).toBe(b.fork(3).nextFloat());
  });

  it('guarantees open-interval (0, 1) floats over 100,000 draws across edge seeds', () => {
    for (const seed of [0, 1, 0xffffffff, -1, 123456789]) {
      const rng = new SeededRng(seed);
      for (let i = 0; i < 20_000; i++) {
        const u = rng.nextFloat();
        expect(u).toBeGreaterThan(0);
        expect(u).toBeLessThan(1);
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Scaffold root `pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, and `packages/des-core/{package.json,tsconfig.json,vitest.config.ts}`, run `corepack pnpm install`, then run:
`pnpm --filter @digitwin/des-core test -- heap-and-rng`
Expected: FAIL with module not found (`../src/heap.js`).

- [ ] **Step 3: Implement `EventQueue`, `SimClock`, and `SeededRng`**

In `packages/des-core/src/heap.ts`, implement `MinHeap<T>` (0-indexed binary heap using sift-up/sift-down), `EventQueue` assigning monotonically increasing `sequenceId` per `push()`, and `SimClock` enforcing `t >= this.now` and rejecting `NaN`/negative timestamps. In `packages/des-core/src/rng.ts`, implement `SeededRng` using `Mulberry32` and map the 32-bit unsigned integer `(x >>> 0)` to `(x + 0.5) / 4294967296` so `0 < u < 1` strictly holds; implement `fork(streamId)` via deterministic hash mixing of seed and `streamId`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- heap-and-rng`
Expected: PASS (4 passed).

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json pnpm-lock.yaml packages/des-core
git commit -m "feat(des-core): bootstrap monorepo, event min-heap, and Mulberry32 RNG"
```

---

### Task 2: Statistical Distribution Samplers (`@stdlib/stats-base-dists`)

**Files:**
- Modify: `packages/des-core/package.json` (add `@stdlib/stats-base-dists-normal-quantile`, `@stdlib/stats-base-dists-lognormal-quantile`, `@stdlib/stats-base-dists-weibull-quantile`, `@stdlib/stats-base-dists-triangular-quantile`, `@stdlib/stats-base-dists-exponential-quantile`, `@stdlib/stats-base-dists-uniform-quantile`, `@stdlib/stats-base-dists-t-quantile`)
- Create: `packages/des-core/src/distributions.ts`
- Test: `packages/des-core/tests/distributions.test.ts`

**Interfaces:**
- Consumes: `SeededRng` from `./rng.js`
- Produces:
  - `export type DistributionSpec = { type: 'constant'; value: number } | { type: 'normal'; mean: number; stdDev: number; min?: number } | { type: 'lognormal'; mu: number; sigma: number } | { type: 'weibull'; shape: number; scale: number } | { type: 'triangular'; min: number; mode: number; max: number } | { type: 'exponential'; rate: number } | { type: 'uniform'; min: number; max: number } | { type: 'empirical'; samples: number[] }`
  - `export function validateDistribution(spec: DistributionSpec): string | null`
  - `export function sampleDistribution(spec: DistributionSpec, rng: SeededRng): number`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/distributions.test.ts
import { describe, expect, it } from 'vitest';
import { sampleDistribution, validateDistribution, type DistributionSpec } from '../src/distributions.js';
import { SeededRng } from '../src/rng.js';

describe('distributions', () => {
  it('rejects invalid distribution parameters', () => {
    const bad: DistributionSpec[] = [
      { type: 'normal', mean: 5, stdDev: -1 },
      { type: 'weibull', shape: 0, scale: 10 },
      { type: 'exponential', rate: 0 },
      { type: 'triangular', min: 10, mode: 2, max: 8 },
      { type: 'uniform', min: 5, max: 2 },
      { type: 'empirical', samples: [] },
    ];
    for (const spec of bad) {
      expect(validateDistribution(spec)).not.toBeNull();
      expect(() => sampleDistribution(spec, new SeededRng(1))).toThrow();
    }
  });

  it('produces finite samples and matches theoretical means within 2% over 50k draws', () => {
    const rng = new SeededRng(777);
    const meanOf = (spec: DistributionSpec) => {
      let sum = 0;
      for (let i = 0; i < 50_000; i++) {
        const v = sampleDistribution(spec, rng);
        expect(Number.isFinite(v)).toBe(true);
        sum += v;
      }
      return sum / 50_000;
    };
    expect(meanOf({ type: 'exponential', rate: 0.5 })).toBeCloseTo(2.0, 1);
    expect(meanOf({ type: 'triangular', min: 2, mode: 5, max: 11 })).toBeCloseTo(6.0, 1);
    expect(meanOf({ type: 'uniform', min: 3, max: 9 })).toBeCloseTo(6.0, 1);
    expect(meanOf({ type: 'normal', mean: 10, stdDev: 2, min: 0 })).toBeCloseTo(10.0, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- distributions`
Expected: FAIL with module not found (`../src/distributions.js`).

- [ ] **Step 3: Implement `validateDistribution` and `sampleDistribution`**

Install the `@stdlib/stats-base-dists-*-quantile` dependencies into `packages/des-core`. Implement `validateDistribution` returning a descriptive error string or `null`, and `sampleDistribution` using inverse-CDF sampling `quantile(rng.nextFloat(), ...)` for Normal (clamping to `spec.min` when supplied, or `0` if non-negative duration sampling is requested), Lognormal, Weibull, Triangular (note stdlib parameter order: `(p, a, b, c)` = `(p, min, max, mode)`), Exponential, Uniform, and uniform index pick for `empirical`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- distributions`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/des-core pnpm-lock.yaml
git commit -m "feat(des-core): add validated stdlib inverse-CDF distribution samplers"
```

---

### Task 3: `SimModelDocument` Schema, Validator & Station Stats Tracker

**Files:**
- Create: `packages/des-core/src/schema.ts`, `packages/des-core/src/validator.ts`, `packages/des-core/src/stats.ts`
- Test: `packages/des-core/tests/schema-and-stats.test.ts`

**Interfaces:**
- Consumes: `DistributionSpec`, `validateDistribution` from `./distributions.js`
- Produces:
  - `export const POSE_STRIDE = 8;`
  - `export type StationState = 'processing' | 'idle' | 'blocked' | 'starved' | 'down' | 'setup'`
  - `export type SimNode = ...` (exact union from Spec Section 5: `source`, `queue`, `processor`, `conveyor`, `rotaryTable`, `combiner`, `separator`, `sink`, `logic`)
  - `export interface SimModelDocument { schemaVersion: '1.0.0'; metadata: { name: string; units: 'meters' | 'millimeters'; seed: number }; nodes: SimNode[]; edges: SimEdge[]; resources: ResourcePool[]; plcTags: PlcTagBinding[]; experiments: ExperimentConfig[] }`
  - `export interface KpiSnapshot { simTime: number; totalThroughput: number; totalWip: number; oee: number; meanLeadTime: number; leadTimeSamples: number[]; stations: Record<string, StationKpi> }`
  - `export function validateModel(doc: unknown): { ok: true; value: SimModelDocument } | { ok: false; errors: string[] }`
  - `export class StationStatsTracker { constructor(nodeIds: string[]); setState(nodeId: string, state: StationState, now: number): void; recordDeparture(nodeId: string, leadTime: number): void; updateWip(nodeId: string, delta: number): void; snapshot(now: number): KpiSnapshot }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/schema-and-stats.test.ts
import { describe, expect, it } from 'vitest';
import { validateModel } from '../src/validator.js';
import { StationStatsTracker } from '../src/stats.js';

describe('validateModel', () => {
  it('rejects duplicate nodeIds, dangling edges, and zero-delay logic cycles', () => {
    const res = validateModel({
      schemaVersion: '1.0.0',
      metadata: { name: 'Bad', units: 'meters', seed: 1 },
      nodes: [
        { id: 'l1', name: 'L1', kind: 'logic', logicType: 'Decide', pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'l2', name: 'L2', kind: 'logic', logicType: 'Decide', pose: { position: [1, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'l1', to: 'l2', kind: 'logic' },
        { id: 'e2', from: 'l2', to: 'l1', kind: 'logic' },
        { id: 'e3', from: 'l1', to: 'missing', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => /missing/i.test(e))).toBe(true);
      expect(res.errors.some((e) => /cycle/i.test(e))).toBe(true);
    }
  });
});

describe('StationStatsTracker', () => {
  it('conserves total state duration equal to elapsed simTime and guards t=0 division', () => {
    const stats = new StationStatsTracker(['p1']);
    expect(stats.snapshot(0).oee).toBe(0);
    stats.setState('p1', 'setup', 2);
    stats.setState('p1', 'processing', 5);
    stats.setState('p1', 'blocked', 9);
    const snap = stats.snapshot(10);
    const d = snap.stations['p1'].stateDurations;
    const sum = d.idle + d.setup + d.processing + d.blocked + d.starved + d.down;
    expect(sum).toBeCloseTo(10, 6);
    expect(d.processing).toBeCloseTo(4, 6);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- schema-and-stats`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `schema.ts`, `validator.ts`, and `stats.ts`**

Define all types from Spec Section 5 in `schema.ts`. In `validator.ts`, validate `schemaVersion === '1.0.0'`, unique IDs across nodes/edges/resources/tags, valid distribution specs, valid `from`/`to` node references, and run DFS cycle detection restricted to instantaneous zero-delay nodes (`logic`, `queue`) so material cycles through timed `processor`/`conveyor` nodes are permitted while instantaneous zero-delay cycles fail cleanly. In `stats.ts`, accumulate `now - lastTransitionTime` before switching states, and finalize active states up to `now` on `snapshot(now)` without mutating history.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- schema-and-stats`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/des-core/src packages/des-core/tests
git commit -m "feat(des-core): add SimModelDocument schema, cycle validator, and stats tracker"
```

---

### Task 4: Core Material-Flow Engine (Source, Queue, Processor, Sink, ResourcePool)

**Files:**
- Create: `packages/des-core/src/engine.ts`
- Test: `packages/des-core/tests/mm1-and-blocking.test.ts`

**Interfaces:**
- Consumes: `EventQueue`, `SimClock` from `./heap.js`, `SeededRng` from `./rng.js`, `sampleDistribution` from `./distributions.js`, `SimModelDocument` from `./schema.js`, `validateModel` from `./validator.js`, `StationStatsTracker` from `./stats.js`
- Produces:
  - `export class SimEngine { constructor(doc: SimModelDocument, options?: { seedOverride?: number; tagBus?: TagBusHook }); reset(seed?: number): void; step(): boolean; runUntil(targetTime: number): void; get simTime(): number; getKpiSnapshot(): KpiSnapshot; getActiveEntities(): ReadonlyArray<EntityRuntime> }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/mm1-and-blocking.test.ts
import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';

describe('SimEngine M/M/1 & Queue Blocking', () => {
  it('converges to M/M/1 theoretical utilization (0.80) and wait time (4.0) within 2%', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'MM1', units: 'meters', seed: 101 },
      nodes: [
        { id: 'src', name: 'Source', kind: 'source', interarrival: { type: 'exponential', rate: 0.8 }, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'q', name: 'Queue', kind: 'queue', capacity: 1_000_000, discipline: 'FIFO', pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'proc', name: 'Server', kind: 'processor', processTime: { type: 'exponential', rate: 1.0 }, pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'Sink', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'proc', kind: 'material' },
        { id: 'e3', from: 'proc', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    engine.runUntil(10_000); // warm-up
    const warmSnap = engine.getKpiSnapshot();
    const warmThroughput = warmSnap.totalThroughput;
    const warmLeadSum = warmSnap.leadTimeSamples.reduce((a, b) => a + b, 0);
    const warmLeadN = warmSnap.leadTimeSamples.length;

    engine.runUntil(110_000);
    const endSnap = engine.getKpiSnapshot();
    const util = (endSnap.stations['proc'].stateDurations.processing - warmSnap.stations['proc'].stateDurations.processing) / 100_000;
    const postSamples = endSnap.leadTimeSamples.slice(warmLeadN);
    const meanSojourn = postSamples.reduce((a, b) => a + b, 0) / postSamples.length;
    const meanWait = meanSojourn - 1.0;

    expect(endSnap.totalThroughput - warmThroughput).toBeGreaterThan(75_000);
    expect(Math.abs(util - 0.8) / 0.8).toBeLessThan(0.02);
    expect(Math.abs(meanWait - 4.0) / 4.0).toBeLessThan(0.02);
  });

  it('never loses entities or goes negative WIP when finite queue blocks and unblocks', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'FiniteQueue', units: 'meters', seed: 5 },
      nodes: [
        { id: 'src', name: 'Src', kind: 'source', interarrival: { type: 'constant', value: 1 }, maxEntities: 20, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'q', name: 'Q', kind: 'queue', capacity: 2, discipline: 'FIFO', pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'p', name: 'P', kind: 'processor', processTime: { type: 'constant', value: 5 }, pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
        { id: 's', name: 'S', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'q', kind: 'material' },
        { id: 'e2', from: 'q', to: 'p', kind: 'material' },
        { id: 'e3', from: 'p', to: 's', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    while (engine.step()) {
      const kpi = engine.getKpiSnapshot();
      expect(kpi.totalWip).toBeGreaterThanOrEqual(0);
      expect(kpi.stations['q'].wipCount).toBeLessThanOrEqual(2);
    }
    expect(engine.getKpiSnapshot().totalThroughput).toBe(20);
    expect(engine.getKpiSnapshot().totalWip).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- mm1-and-blocking`
Expected: FAIL with module not found (`../src/engine.js`).

- [ ] **Step 3: Implement `SimEngine` core material-flow & `ResourcePool` acquire/release**

In `packages/des-core/src/engine.ts`, implement push-with-backpressure pull semantics: when a `source` or `processor` completes, check downstream capacity; if full, store the entity as `blockedOutbound` and mark the upstream node `'blocked'`, registering a downstream wake-up callback that retries delivery immediately when space opens. Implement `ResourcePool` waiting queue so `processor` nodes requiring a shared operator acquire before setup/process and release on completion, waking the highest-priority waiting station. Cap `leadTimeSamples` sliding window or store exact count + sum if sample arrays exceed 200k while preserving exact `meanLeadTime`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- mm1-and-blocking`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add packages/des-core/src/engine.ts packages/des-core/tests/mm1-and-blocking.test.ts
git commit -m "feat(des-core): implement core material-flow SimEngine and ResourcePool"
```

---

### Task 5: Manufacturing Primitives, Process Flow Logic & Reliability

**Files:**
- Create: `packages/des-core/src/reliability.ts`
- Modify: `packages/des-core/src/engine.ts`
- Test: `packages/des-core/tests/manufacturing-and-reliability.test.ts`

**Interfaces:**
- Consumes: `SimEngine` (`./engine.js`), `ReliabilitySpec`, `ShiftWindow` (`./schema.js`), `SeededRng` (`./rng.js`)
- Produces:
  - `export class ReliabilityController` (schedules MTBF/MTTR failure/repair events and shift active/off windows)
  - Support in `SimEngine` for `conveyor` (accumulating/non-accumulating + external `runCmd` halt/resume + `photoeyeEntry`/`photoeyeExit` outputs), `rotaryTable`, `combiner`, `separator`, and `logic` (`Batch`, `Split`, `AcquireResource`, `ReleaseResource`, `Decide`).

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/manufacturing-and-reliability.test.ts
import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';

describe('Conveyor halt/resume, RotaryTable, Combiner/Separator & Reliability', () => {
  it('halts and resumes conveyor motion via TagBusHook without losing entities', () => {
    let runCmd = true;
    const tagWrites: Array<{ nodeId: string; prop: string; val: number | boolean }> = [];
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Conv', units: 'meters', seed: 3 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 2 }, maxEntities: 3, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'c1', name: 'C1', kind: 'conveyor', length: 4, speed: 1, accumulating: true, pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'Out', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'c1', kind: 'material' },
        { id: 'e2', from: 'c1', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model, {
      tagBus: {
        readTag: (nodeId, prop) => (nodeId === 'c1' && prop === 'runCmd' ? runCmd : undefined),
        writeTag: (nodeId, prop, val) => tagWrites.push({ nodeId, prop, val }),
      },
    });
    engine.runUntil(2); // entity 1 halfway along conveyor (pos 2m of 4m)
    runCmd = false;
    engine.runUntil(10); // halted for 8s -> 0 throughput
    expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
    runCmd = true;
    engine.runUntil(20); // resumes and finishes all 3
    expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
  });

  it('preempts active processing on MTBF failure and preserves remaining work across MTTR', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'MTBF', units: 'meters', seed: 9 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 100 }, maxEntities: 1, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        {
          id: 'p1', name: 'P1', kind: 'processor',
          processTime: { type: 'constant', value: 10 },
          reliability: { mtbf: { type: 'constant', value: 4 }, mttr: { type: 'constant', value: 5 }, preemptActive: true },
          pose: { position: [2, 0, 0], rotation: [0, 0, 0] },
        },
        { id: 'sink', name: 'Out', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'p1', kind: 'material' },
        { id: 'e2', from: 'p1', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    engine.runUntil(30);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(1);
    expect(kpi.stations['p1'].stateDurations.down).toBeGreaterThanOrEqual(5);
    expect(kpi.stations['p1'].stateDurations.processing).toBeCloseTo(10, 4);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- manufacturing-and-reliability`
Expected: FAIL.

- [ ] **Step 3: Implement `ReliabilityController`, Conveyor halt/resume, RotaryTable, Combiner, Separator, and Logic nodes**

In `packages/des-core/src/reliability.ts`, track active `remainingProcessTime` on preemption so when `FAILURE` hits at `t`, the pending `PROCESS_COMPLETE` event is cancelled (via a generation token), state transitions to `'down'`, and on `REPAIR` at `t + mttr` (and shift active), `PROCESS_COMPLETE` reschedules for `now + remainingProcessTime`. On conveyors, store per-item `(enterTime, progressMeters)` and recompute positions when `runCmd` toggles `false`/`true`, emitting `photoeyeEntry`/`photoeyeExit` writes via `TagBusHook`. Implement `RotaryTable` synchronous indexing of N pockets, `Combiner` batching `batchSize` inputs into 1 output, `Separator` splitting 1 into `splitCount`, and `Decide` probabilistic/weighted edge selection.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- manufacturing-and-reliability`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/des-core/src/reliability.ts packages/des-core/src/engine.ts packages/des-core/tests/manufacturing-and-reliability.test.ts
git commit -m "feat(des-core): add conveyor halt/resume, rotary table, combiner/separator, and MTBF/MTTR"
```

---

### Task 6: Dual-Rate Telemetry Buffers & Web Worker RPC Bridge

**Files:**
- Create: `packages/des-core/src/telemetry.ts`, `packages/des-core/src/worker.ts`
- Test: `packages/des-core/tests/telemetry-and-worker.test.ts`

**Interfaces:**
- Consumes: `SimEngine` (`./engine.js`), `POSE_STRIDE`, `KpiSnapshot`, `SimModelDocument` (`./schema.js`)
- Produces:
  - `export interface TagBusHook { readTag(nodeId: string, property: string): number | boolean | undefined; writeTag(nodeId: string, property: string, value: number | boolean): void }`
  - `export class PoseBufferWriter { write(entities: ReadonlyArray<EntityRuntime>): Float32Array; static decode(buffer: Float32Array): Array<{ entityId: number; position: [number, number, number]; rotation: [number, number, number]; stateCode: number }> }`
  - `export type WorkerInboundMessage = { type: 'LOAD_MODEL'; model: SimModelDocument } | { type: 'START'; speed: number; headless?: boolean } | { type: 'PAUSE' } | { type: 'RESET'; seed?: number } | { type: 'SET_TAG'; nodeId: string; property: string; value: number | boolean }`
  - `export type WorkerOutboundMessage = { type: 'POSE_FRAME'; simTime: number; buffer: Float32Array } | { type: 'KPI_SNAPSHOT'; snapshot: KpiSnapshot } | { type: 'TAG_OUTPUTS'; writes: Array<{ nodeId: string; property: string; value: number | boolean }> } | { type: 'ERROR'; message: string }`
  - `export class SimWorkerHost { constructor(postMessage: (msg: WorkerOutboundMessage, transfer?: Transferable[]) => void); handleMessage(msg: WorkerInboundMessage): void; tick(wallDeltaMs: number): void }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/telemetry-and-worker.test.ts
import { describe, expect, it } from 'vitest';
import { PoseBufferWriter } from '../src/telemetry.js';
import { SimWorkerHost } from '../src/worker.js';
import type { SimModelDocument } from '../src/schema.js';

describe('PoseBufferWriter & SimWorkerHost', () => {
  it('encodes and decodes POSE_STRIDE=8 buffers accurately', () => {
    const writer = new PoseBufferWriter();
    const buf = writer.write([{ entityId: 7, position: [1.5, 0.8, -2], rotation: [0, 1.57, 0], stateCode: 2 }]);
    expect(buf.length).toBe(8);
    const decoded = PoseBufferWriter.decode(buf);
    expect(decoded[0].entityId).toBe(7);
    expect(decoded[0].position[0]).toBeCloseTo(1.5, 4);
    expect(decoded[0].stateCode).toBe(2);
  });

  it('suppresses POSE_FRAME in headless mode and applies SET_TAG commands', () => {
    const sent: string[] = [];
    const host = new SimWorkerHost((msg) => sent.push(msg.type));
    const doc: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'W', units: 'meters', seed: 1 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 1 }, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'c1', name: 'C', kind: 'conveyor', length: 3, speed: 1, accumulating: false, pose: { position: [1, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'K', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'c1', kind: 'material' },
        { id: 'e2', from: 'c1', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    host.handleMessage({ type: 'LOAD_MODEL', model: doc });
    host.handleMessage({ type: 'SET_TAG', nodeId: 'c1', property: 'runCmd', value: false });
    host.handleMessage({ type: 'START', speed: 10, headless: true });
    host.tick(100);
    expect(sent).not.toContain('POSE_FRAME');
    expect(sent).toContain('KPI_SNAPSHOT');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- telemetry-and-worker`
Expected: FAIL.

- [ ] **Step 3: Implement `telemetry.ts` and `worker.ts`**

Implement `PoseBufferWriter` allocating a fresh `Float32Array(entities.length * POSE_STRIDE)` per frame when `headless === false` so `postMessage(..., [buf.buffer])` transfers zero-copy ownership safely without detaching a shared buffer still referenced by the worker. In `SimWorkerHost`, emit `POSE_FRAME` every ~16.67 ms (60 Hz) when not headless, and `KPI_SNAPSHOT` every 100 ms (10 Hz).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/des-core test -- telemetry-and-worker`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/des-core/src/telemetry.ts packages/des-core/src/worker.ts packages/des-core/tests/telemetry-and-worker.test.ts
git commit -m "feat(des-core): add dual-rate telemetry pose buffer and Worker RPC host"
```

---

### Task 7: Multi-Replication Monte Carlo Experimenter & Phase 1 Gate

**Files:**
- Create: `packages/des-core/src/experimenter.ts`, `packages/des-core/src/index.ts`
- Test: `packages/des-core/tests/experimenter.test.ts`

**Interfaces:**
- Consumes: `SimEngine` (`./engine.js`), `ExperimentConfig`, `SimModelDocument` (`./schema.js`), `@stdlib/stats-base-dists-t-quantile`
- Produces:
  - `export interface MetricSummary { mean: number; stdDev: number; ci95Low: number; ci95High: number }`
  - `export interface ExperimentResult { configId: string; replications: Array<{ index: number; seed: number; throughput: number; oee: number; meanLeadTime: number }>; summary: { throughput: MetricSummary; oee: MetricSummary; meanLeadTime: MetricSummary } }`
  - `export function runExperiment(doc: SimModelDocument, config: ExperimentConfig): ExperimentResult`

- [ ] **Step 1: Write the failing test**

```ts
// packages/des-core/tests/experimenter.test.ts
import { describe, expect, it } from 'vitest';
import { runExperiment } from '../src/index.js';
import type { SimModelDocument } from '../src/schema.js';

describe('runExperiment', () => {
  const doc: SimModelDocument = {
    schemaVersion: '1.0.0',
    metadata: { name: 'Exp', units: 'meters', seed: 1 },
    nodes: [
      { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'exponential', rate: 0.5 }, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
      { id: 'p', name: 'P', kind: 'processor', processTime: { type: 'exponential', rate: 1.0 }, pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
      { id: 's', name: 'Sink', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
    ],
    edges: [
      { id: 'e1', from: 'src', to: 'p', kind: 'material' },
      { id: 'e2', from: 'p', to: 's', kind: 'material' },
    ],
    resources: [],
    plcTags: [],
    experiments: [],
  };

  it('computes 95% Student-t CIs across N=10 replications and handles N=1 without NaN', () => {
    const single = runExperiment(doc, { id: 'e1', name: 'One', replications: 1, warmupDuration: 100, runDuration: 500, baseSeed: 10 });
    expect(Number.isFinite(single.summary.throughput.ci95Low)).toBe(true);
    expect(single.summary.throughput.ci95Low).toBe(single.summary.throughput.mean);

    const multi = runExperiment(doc, { id: 'e2', name: 'Ten', replications: 10, warmupDuration: 200, runDuration: 2000, baseSeed: 10 });
    expect(multi.replications).toHaveLength(10);
    expect(multi.summary.throughput.ci95Low).toBeLessThan(multi.summary.throughput.mean);
    expect(multi.summary.throughput.ci95High).toBeGreaterThan(multi.summary.throughput.mean);
  });

  it('rejects warmupDuration >= runDuration', () => {
    expect(() =>
      runExperiment(doc, { id: 'bad', name: 'Bad', replications: 3, warmupDuration: 500, runDuration: 500, baseSeed: 1 })
    ).toThrow(/warmup/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/des-core test -- experimenter`
Expected: FAIL.

- [ ] **Step 3: Implement `experimenter.ts` and `index.ts`**

Validate `replications >= 1` and `0 <= warmupDuration < runDuration`. Derive each replication seed as `(config.baseSeed + i * 10007) >>> 0`, run to `warmupDuration` to snapshot baseline throughput/leadTime/stateDurations, then run to `runDuration` and subtract warm-up baseline. For `N === 1`, set `stdDev = 0` and `ci95Low = ci95High = mean`; for `N >= 2`, compute `tCrit = tQuantile(0.975, N - 1)` via `@stdlib/stats-base-dists-t-quantile` and `halfWidth = tCrit * (stdDev / Math.sqrt(N))`. Export all public APIs from `packages/des-core/src/index.ts`.

- [ ] **Step 4: Run full Phase 1 verification gate**

Run: `pnpm --filter @digitwin/des-core test && pnpm --filter @digitwin/des-core typecheck`
Expected: PASS across all tests and 0 TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add packages/des-core/src/experimenter.ts packages/des-core/src/index.ts packages/des-core/tests/experimenter.test.ts
git commit -m "feat(des-core): add Monte Carlo experimenter with 95% Student-t CI and barrel exports"
```
