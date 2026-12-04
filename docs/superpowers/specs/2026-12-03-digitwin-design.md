# DigiTwin — Web-First 3D Discrete-Event Simulator Design Specification

> **Repository:** `https://github.com/SkinnDeep/digitwin.git`  
> **GitHub Pages Target:** `https://skinndeep.github.io/digitwin/` (Vite `base: '/digitwin/'`)  
> **Local Workspace Root:** `C:\Users\funny\Documents\Codex\2026-12-03\digitwin`  
> **Status:** Approved Architecture Spec (Locked Decisions)  
> **Workflow:** [obra/superpowers](https://github.com/obra/superpowers) (`brainstorming` → `using-git-worktrees` → `writing-plans` → `subagent-driven-development` / `executing-plans`)

---

## 1. Intent & Why

Build **DigiTwin**, an open-source, browser-native 3D Discrete-Event Simulation (DES) studio inspired by FlexSim for manufacturing workcells, logistics flows, and general queueing systems. Users can open a zero-install URL on GitHub Pages to author 3D layouts + 2D Process Flow graphs, run deterministic seeded Monte Carlo experiments, visualize live OEE and bottleneck heatmaps, import client-side STEP CAD geometry, and optionally connect real factory PLCs via browser Soft-PLC, Web Serial Modbus RTU, a lightweight local WebSocket bridge, or a Tauri 2.0 desktop shell.

### Goals
- **General-Purpose & Manufacturing DES:** Support sources, queues/buffers, processors, conveyors, rotary indexing tables, combiners/separators, sinks, and shared resource/operator pools.
- **Statistical Variation & Experimentation:** Seeded stochastic distributions (Constant, Normal, Lognormal, Weibull, Triangular, Exponential, Uniform, Empirical CSV), MTBF/MTTR equipment breakdowns, shift schedules, and N-replication Monte Carlo experiments with 95% Student-t confidence intervals.
- **Dual 3D + 2D Authoring:** Drag-and-drop 3D factory floor synced bidirectionally with a 2D node-based Process Flow logic editor, backed by a single human-readable `.digitwin.json` schema (`SimModelDocument`).
- **Live Dashboards & Export:** Automatic station state tracking (`processing`, `idle`, `blocked`, `starved`, `down`, `setup`), OEE, throughput, WIP vs. lead-time histograms, 3D bottleneck heatmaps, and RFC-4180 CSV / JSON export.
- **Tiered 3D Asset & CAD Pipeline:** Procedural parametric primitives, Meshopt/WebP-compressed glTF/GLB assets with `<InstancedMesh>` workpiece rendering, and client-side STEP CAD tessellation (`occt-import-js` WASM in a Web Worker with zero-vertex validation).
- **Protocol-Agnostic PLC Connectivity:** Hardware-in-the-loop (HIL) emulation via a unified virtual I/O `TagTable` supporting built-in Soft-PLC, Web Serial Modbus RTU, OPC-UA (`node-opcua`), Modbus TCP (`jsmodbus`), and Allen-Bradley EtherNet/IP (CIP) / RSLogix tag mapping.
- **Optional Vision AI Importer (BYOK):** Serverless, user-supplied Gemini API key (`localStorage` only) converting floorplan photos/sketches into metric-scaled 3D layouts and short cell videos into human-verified fitted cycle-time distributions.

### Non-Goals
- Cloud-hosted multi-tenant SaaS backend, user accounts, or server-side simulation execution.
- Server-stored API keys or telemetry collection.
- Proprietary binary project file formats.
- Electron-based desktop packaging (120–200 MB overhead).

### Anti-Goals
- Calling React `setState` inside `useFrame` or storing 60 Hz workpiece poses in React/Zustand state (stalls 3D rendering).
- Using `Math.random()` anywhere in the DES kernel or experimentation engine (breaks deterministic seed replay).
- Importing OPC-UA, Modbus, Web Serial, or CIP libraries inside `packages/des-core` or 3D scene components (breaks protocol isolation).
- Running STEP CAD WASM tessellation or multi-replication Monte Carlo loops on the main browser UI thread.

---

## 2. Approaches Considered & Locked Decisions

### Deployment & Repo Approaches Evaluated
1. **Static SPA Only (Vite + GitHub Pages):** Zero install and simplest CI, but browsers cannot open raw TCP sockets for OPC-UA, Modbus TCP, or Allen-Bradley EtherNet/IP CIP. *Rejected as sole runtime because it blocks factory-floor Ethernet PLC HIL testing.*
2. **Electron Monolith:** Full Node/TCP access out of the box, but forces a 120–200 MB download before anyone can try a model and sacrifices instant web sharing. *Rejected due to distribution friction.*
3. **Hybrid pnpm Monorepo (Static GitHub Pages + Local WS Bridge + Tauri 2.0 Desktop):** One shared React + R3F frontend (`apps/web-studio`) backed by a pure-TS Web Worker DES kernel (`packages/des-core`), a protocol-agnostic PLC layer (`packages/plc-bridge`), and optional `apps/desktop-tauri` (2–10 MB Tauri 2.0 shell). *Selected.*

### Locked User Decisions
1. **Repository & Remote:** Standalone repo at `C:\Users\funny\Documents\Codex\2026-12-03\digitwin`, remote `https://github.com/SkinnDeep/digitwin.git`, GitHub Pages subpath `/digitwin/`. Never modify unrelated projects (`StatCraft`).
2. **Phase 3 PLC Protocol Priority:** Support **both** cross-vendor **OPC-UA + Modbus TCP** and **Allen-Bradley EtherNet/IP (CIP) / RSLogix** tag mapping in Phase 3 (alongside browser Soft-PLC and Web Serial Modbus RTU).
3. **Default Showcase Template:** Seed the GitHub Pages demo with a **discrete manufacturing workcell** (Source → Infeed Conveyor → 6-Station Rotary Indexing Table + shared Articulated Robot Arm → Outfeed Conveyor → Sink) with stochastic cycle times, MTBF/MTTR, and pre-wired virtual PLC tags.
4. **Day-One Repo Structure:** Initialize the full **pnpm monorepo** from Phase 1.

---

## 3. Monorepo Layout & Packages

```text
digitwin/
├── .github/
│   └── workflows/
│       └── deploy-pages.yml          # pnpm test + web-studio build + GitHub Pages deploy
├── docs/
│   └── superpowers/
│       ├── specs/
│       │   └── 2026-12-03-digitwin-design.md
│       └── plans/
│           ├── 2026-12-03-phase-1-des-core.md
│           ├── 2026-12-03-phase-2-web-studio.md
│           ├── 2026-12-03-phase-3-plc-bridge-and-tauri.md
│           └── 2026-12-03-phase-4-vision-ai.md
├── packages/
│   ├── des-core/                     # @digitwin/des-core — headless DES kernel, RNG, distributions, schema, worker RPC
│   ├── plc-bridge/                   # @digitwin/plc-bridge — TagTable, Soft-PLC, WebSerial, OPC-UA, Modbus TCP, EtherNet/IP CIP
│   └── vision-ai/                    # @digitwin/vision-ai — BYOK Gemini Vision layout extractor & video time-study fitter
├── apps/
│   ├── web-studio/                   # @digitwin/web-studio — Vite + React + R3F + React Flow + Recharts + STEP WASM
│   └── desktop-tauri/                # @digitwin/desktop-tauri — Tauri 2.0 wrapper + native file I/O & embedded PLC bridge
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

---

## 4. Architectural Invariants & Threading Model

1. **Zero Simulation Logic in React State or `useFrame`:** The DES event loop runs exclusively inside a dedicated Web Worker hosting `@digitwin/des-core`. React components never advance simulation clocks or run event scheduling.
2. **Dual-Rate Telemetry Bus:**
   - **Pose Stream (60 Hz):** Worker writes active entity poses into a transferable `Float32Array` buffer with fixed **stride = 8 floats** per entity: `[entityId, x, y, z, rx, ry, rz, stateCode]`. The viewport mutates `<InstancedMesh>` matrices directly inside `useFrame` from a mutable non-React ref (`PoseBufferStore`).
   - **KPI Stream (10 Hz):** Worker emits aggregated `KpiSnapshot` JSON to Zustand stores for dashboard charts and 3D bottleneck tinting.
   - **Headless Fast-Forward Mode:** Multi-replication Monte Carlo runs and 100x+ batch runs disable pose streaming and execute at maximum CPU speed.
3. **Deterministic Reproducibility:** Every stochastic draw comes from a seeded `Mulberry32` PRNG stream owned by the simulation run (`nextFloat()` constrained to open interval `(0, 1)` so inverse-CDF quantiles never receive `0` or `1`). Re-running with the same seed yields bit-identical event logs.
4. **Protocol-Agnostic PLC Tag Table:** DES nodes and 3D sensors interact solely with named `PlcTagBinding` entries via `TagBusHook` / `TagTable`. Protocol drivers (`SoftPlcDriver`, `WebSerialModbusRtuDriver`, `OpcUaDriver`, `ModbusTcpDriver`, `EthernetIpDriver`) implement a uniform `PlcDriver` contract and can be hot-swapped without altering any model JSON.

---

## 5. Core TypeScript Data Contracts

```ts
export type DistributionSpec =
  | { type: 'constant'; value: number }
  | { type: 'normal'; mean: number; stdDev: number; min?: number }
  | { type: 'lognormal'; mu: number; sigma: number }
  | { type: 'weibull'; shape: number; scale: number }
  | { type: 'triangular'; min: number; mode: number; max: number }
  | { type: 'exponential'; rate: number }
  | { type: 'uniform'; min: number; max: number }
  | { type: 'empirical'; samples: number[] };

export type StationState =
  | 'processing'
  | 'idle'
  | 'blocked'
  | 'starved'
  | 'down'
  | 'setup';

export interface Pose3D {
  position: [number, number, number];
  rotation: [number, number, number];
  scale?: [number, number, number];
}

export interface ReliabilitySpec {
  mtbf: DistributionSpec;
  mttr: DistributionSpec;
  preemptActive?: boolean;
}

export interface ShiftWindow {
  startSec: number;
  endSec: number;
}

export interface SimNodeBase {
  id: string;
  name: string;
  pose: Pose3D;
  assetRef?: { kind: 'procedural' | 'glb' | 'step'; uri?: string; params?: Record<string, number> };
}

export type SimNode =
  | (SimNodeBase & { kind: 'source'; interarrival: DistributionSpec; maxEntities?: number; entityType?: string })
  | (SimNodeBase & { kind: 'queue'; capacity: number; discipline: 'FIFO' | 'LIFO' })
  | (SimNodeBase & {
      kind: 'processor';
      processTime: DistributionSpec;
      setupTime?: DistributionSpec;
      requiredResource?: { poolId: string; quantity: number };
      reliability?: ReliabilitySpec;
      shifts?: ShiftWindow[];
    })
  | (SimNodeBase & { kind: 'conveyor'; length: number; speed: number; accumulating: boolean; slotSpacing?: number })
  | (SimNodeBase & { kind: 'rotaryTable'; stations: number; indexTime: number; dwellTime: DistributionSpec })
  | (SimNodeBase & { kind: 'combiner'; batchSize: number; processTime: DistributionSpec })
  | (SimNodeBase & { kind: 'separator'; splitCount: number; processTime: DistributionSpec })
  | (SimNodeBase & { kind: 'sink' })
  | (SimNodeBase & {
      kind: 'logic';
      logicType: 'Batch' | 'Split' | 'AcquireResource' | 'ReleaseResource' | 'Decide';
      poolId?: string;
      quantity?: number;
      branches?: Array<{ edgeId: string; weight: number }>;
    });

export interface SimEdge {
  id: string;
  from: string;
  to: string;
  kind: 'material' | 'logic';
  weight?: number;
}

export interface ResourcePool {
  id: string;
  name: string;
  capacity: number;
  pose?: Pose3D;
}

export interface PlcTagBinding {
  id: string;
  direction: 'input' | 'output';
  dataType: 'bool' | 'int16' | 'int32' | 'float32';
  simTarget: { nodeId: string; property: string };
  address: string;
  protocolMeta?: {
    protocol?: 'soft' | 'opcua' | 'modbus-tcp' | 'modbus-rtu' | 'ethernet-ip';
    unitId?: number;
    registerType?: 'coil' | 'discrete' | 'holding' | 'input';
    cipSlot?: number;
    cipProgram?: string;
    cipElementPath?: string;
  };
}

export interface ExperimentConfig {
  id: string;
  name: string;
  replications: number;
  warmupDuration: number;
  runDuration: number;
  baseSeed: number;
}

export interface SimModelDocument {
  schemaVersion: '1.0.0';
  metadata: { name: string; units: 'meters' | 'millimeters'; seed: number };
  nodes: SimNode[];
  edges: SimEdge[];
  resources: ResourcePool[];
  plcTags: PlcTagBinding[];
  experiments: ExperimentConfig[];
}

export const POSE_STRIDE = 8; // [entityId, x, y, z, rx, ry, rz, stateCode]

export interface StationKpi {
  nodeId: string;
  state: StationState;
  stateDurations: Record<StationState, number>;
  utilization: number;
  availability: number;
  throughputCount: number;
  wipCount: number;
}

export interface KpiSnapshot {
  simTime: number;
  totalThroughput: number;
  totalWip: number;
  oee: number;
  meanLeadTime: number;
  leadTimeSamples: number[];
  stations: Record<string, StationKpi>;
}
```

---

## 6. Subsystem Specifications & Verification Gates

### Phase 1: Headless DES Core (`@digitwin/des-core`)
- **Scheduler & RNG:** Binary min-heap priority queue ordered by `(timestamp, priority, sequenceId)` + `SeededRng` (`Mulberry32`) + stream forking.
- **Distributions:** `@stdlib/stats-base-dists` quantile functions (`normal`, `lognormal`, `weibull`, `triangular`, `exponential`, `uniform`, `t` for 95% CI) + `empirical` + `constant`.
- **Entities & Reliability:** Material-flow (`Source`, `Queue`, `Processor`, `Conveyor`, `RotaryTable`, `Combiner`, `Separator`, `Sink`), Process Flow logic (`Batch`, `Split`, `AcquireResource`, `ReleaseResource`, `Decide`), shared `ResourcePool`, MTBF/MTTR interrupts, and shift windows.
- **Worker RPC & Experimenter:** Transferable `Float32Array` 60 Hz pose writer, 10 Hz `KpiSnapshot` emitter, `TagBusHook`, and N-replication Monte Carlo runner with warm-up discard and 95% Student-t CI.
- **Gate:** Vitest verifies deterministic replay, zero negative WIP/queue lengths, and M/M/1 ($\lambda=0.8, \mu=1.0$) utilization and mean wait time convergence within 2%.

### Phase 2: Web Studio MVP (`@digitwin/web-studio`)
- **3D Viewport:** React Three Fiber + `@react-three/drei` (`OrbitControls`, `TransformControls`, `Grid`, `Environment`), `dpr={[1, 2]}`, `frameloop` switching (`'always'` vs `'demand'`), procedural primitives, GLB loader, `<InstancedMesh>` workpiece pool, and 3D bottleneck heatmap colors.
- **2D Process Flow:** `@xyflow/react` bidirectionally synced with `SimModelDocument.nodes` and `edges`.
- **Showcase Template:** Discrete manufacturing workcell (conveyor + 6-station rotary indexing table + articulated robot arm + outfeed conveyor).
- **Dashboards & CAD:** Recharts OEE / state breakdown / WIP vs. lead-time histogram, Experiment CI drawer, RFC-4180 CSV & JSON export, `occt-import-js` WASM STEP loader in a Web Worker with explicit zero-vertex check (`FALLBACK_TO_GLB`).
- **Deployment:** `.github/workflows/deploy-pages.yml` targeting `https://skinndeep.github.io/digitwin/`.
- **Gate:** Playwright E2E loads the 6-station workcell, runs an 8-hour shift at fast-forward/100x speed in `< 2 s`, verifies non-zero throughput and valid CSV download, and `pnpm --filter @digitwin/web-studio build` passes.

### Phase 3: PLC Bridge & Tauri 2.0 (`@digitwin/plc-bridge`, `@digitwin/desktop-tauri`)
- **Tag Table & Soft-PLC:** Unified `TagTable` with configurable scan cycle, dirty-diff batching, strict type clamping, failsafe zeroing on disconnect, and safe AST `SoftPlcDriver` (no `eval`).
- **Browser Direct Serial:** `WebSerialModbusRtuDriver` with pure-TS CRC-16 Modbus RTU framing over `navigator.serial`.
- **Local WS Bridge & Desktop Drivers:** `OpcUaDriver` (`node-opcua`), `ModbusTcpDriver` (`jsmodbus` pure JS — avoids native Windows `node-gyp` build failures), and `EthernetIpDriver` (`st-ethernet-ip`) + RSLogix/Studio 5000 tag address parser (`Program:...`, UDT dot-paths, array indices) + CSV/L5X tag importer. Local WebSocket bridge binds strictly to `127.0.0.1` (`ws://127.0.0.1:<port>`).
- **Desktop Shell:** Tauri 2.0 app bundling `apps/web-studio` with native file dialogs and embedded PLC bridge control.
- **Gate:** Automated loopback tests against in-process OPC-UA, Modbus TCP, and mock CIP servers trigger virtual `Photoeye_Exit`, receive `RunCmd = false` within `< 25 ms`, and halt/resume conveyor motion cleanly; `cargo check` / `cargo test` pass on Windows.

### Phase 4: Optional Vision AI Importer (`@digitwin/vision-ai`)
- **BYOK Client:** `@google/genai` browser client reading user key strictly from `localStorage` (`digitwin.geminiApiKey`), never persisted in `SimModelDocument` or logged.
- **Photo-to-Layout:** Structured JSON prompt (`responseSchema`) + resilient parser (`parseAndSanitizeLayoutJson`) + 2-point metric scale calibration canvas converting normalized image coordinates into world meters.
- **Video Time-Study:** Gemini Video Understanding timestamp extraction (`MM:SS` / `MM:SS.mmm`) + interactive outlier scrubber + MLE/quantile fitter for Normal, Lognormal, Weibull, and Triangular ranked by Kolmogorov-Smirnov statistic.
- **Gate:** Golden-fixture tests validate resilient JSON parsing on malformed/markdown-fenced responses and confirm synthetic parameter recovery within 5%.

---

## 7. Left to the Builder

Concrete Tailwind/CSS styling tokens, exact procedural mesh bevel/color proportions, internal helper file splits inside components, and optional UX animations not constrained by the four architectural invariants above are left to the implementing engineer.
