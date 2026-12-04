# DigiTwin — Subagent-Driven Execution Handoff

> **Status:** Design spec and Phase 1–4 TDD plans are approved and committed locally on `main`. No application code has been written yet.  
> **Approved Execution Mode:** **`superpowers:subagent-driven-development`** (user-selected).

---

## 1. Project Root, Remote & Hard Boundary

- **Working Directory:** `C:\Users\funny\Documents\Codex\2026-12-03\digitwin`
- **Git Branch & Base Commit:** `main` (`9a0cfb8` — `docs: add DigiTwin design spec and Phase 1-4 TDD plans`)
- **Git Remote:** `origin` = `https://github.com/SkinnDeep/digitwin.git` (**not yet pushed**; ask the user before pushing)
- **GitHub Pages Target URL:** `https://skinndeep.github.io/digitwin/` (Vite `base: '/digitwin/'`)
- **CRITICAL GUARDRAIL:** **NEVER touch StatCraft (`C:\Users\funny\Documents\Codex\2026-10-12\us`).** Do not create, modify, read, or delete files in that directory. All work lives strictly inside `C:\Users\funny\Documents\Codex\2026-12-03\digitwin`.

---

## 2. Approved Execution Workflow

The user explicitly chose **Subagent-driven** execution:
1. Invoke **`superpowers:subagent-driven-development`** (and optionally **`superpowers:using-git-worktrees`** if isolating phases/branches).
2. **Do NOT re-run `brainstorming`** or reopen the locked decisions below.
3. For each bite-sized task across Phases 1 → 4:
   - Dispatch a fresh implementer subagent with that task's exact specification, file paths, interfaces, and TDD steps (fail -> verify fail -> minimal pass -> verify pass -> commit).
   - Dispatch a fresh reviewer subagent to verify spec/interface compliance and code quality before advancing to the next task.
   - Commit each completed task cleanly on the branch.
   - Pass the phase's automated verification gate before starting the next phase.

---

## 3. Locked User Decisions

1. **Standalone Repository & Subpath:** New repo `SkinnDeep/digitwin` outside StatCraft; static SPA deploys to `https://skinndeep.github.io/digitwin/` (`base: '/digitwin/'`).
2. **Phase 3 PLC Protocols:** Support **both** cross-vendor **OPC-UA (`node-opcua`) + Modbus TCP (`jsmodbus`)** **and** **Allen-Bradley EtherNet/IP CIP (`st-ethernet-ip`) / RSLogix CSV & L5X tag mapping**, alongside browser **Soft-PLC** (safe AST, no `eval`) and **Web Serial Modbus RTU**. (`jsmodbus` is pure JS to avoid native C++ `node-gyp` build issues on Windows.)
3. **Default Showcase Template:** Discrete manufacturing workcell — `src-1` (Source) → `conv-infeed` (Conveyor) → `rotary-6` (6-station Rotary Indexing Table) → `proc-inspect` (Processor sharing `robot-arm-1` `ResourcePool`, with MTBF/MTTR) → `conv-outfeed` (Conveyor) → `sink-1` (Sink), plus pre-wired virtual PLC tags.
4. **Day-One Monorepo:** Full **pnpm monorepo** from Phase 1 Task 1:
   - `packages/des-core` (`@digitwin/des-core`)
   - `packages/plc-bridge` (`@digitwin/plc-bridge`)
   - `packages/vision-ai` (`@digitwin/vision-ai`)
   - `apps/web-studio` (`@digitwin/web-studio`)
   - `apps/desktop-tauri` (`@digitwin/desktop-tauri`)

---

## 4. Verified Local Toolchain (Windows / PowerShell)

- **Node.js:** `v24.14.0`
- **npm:** `11.9.0`
- **Corepack:** `0.34.6` (`pnpm` is **not** on `PATH` by default — activate via `corepack enable pnpm` or run commands as `corepack pnpm ...`)
- **Git:** `2.55.0.windows.3` (`user.name=SkinnDeep`, `user.email=78509527+SkinnDeep@users.noreply.github.com`)
- **Rust / Cargo:** `rustc 1.99.0` / `cargo 1.99.0` (ready for Phase 3 Tauri 2.0 `cargo check` / `cargo test`)

---

## 5. Source-of-Truth Docs & Ordered Execution Map

- **Architecture Spec:** [docs/superpowers/specs/2026-12-03-digitwin-design.md](docs/superpowers/specs/2026-12-03-digitwin-design.md)
- **Phase 1 — Headless DES Core (`@digitwin/des-core`):** [docs/superpowers/plans/2026-12-03-phase-1-des-core.md](docs/superpowers/plans/2026-12-03-phase-1-des-core.md)
  - *7 tasks:* Monorepo bootstrap + min-heap/Mulberry32 RNG → `@stdlib/stats-base-dists-*` samplers → `SimModelDocument` schema/validator/stats → core material-flow `SimEngine` → conveyor/rotary/combiner/separator/logic/MTBF-MTTR → dual-rate telemetry + Worker RPC → 95% Student-t Monte Carlo experimenter.
  - *Gate:* Vitest verifies deterministic replay, zero negative WIP/queue lengths, M/M/1 ($\lambda=0.8, \mu=1.0$) utilization & wait-time convergence within 2%, and `N=1` / `N=10` CI bounds.
- **Phase 2 — Web Studio MVP (`@digitwin/web-studio`):** [docs/superpowers/plans/2026-12-03-phase-2-web-studio.md](docs/superpowers/plans/2026-12-03-phase-2-web-studio.md)
  - *7 tasks:* Vite (`base: '/digitwin/'`) + Zustand + non-React `PoseBufferStore` → 6-station workcell template → R3F viewport + procedural primitives + `<InstancedMesh>` pool → bidirectional `@xyflow/react` 2D Process Flow → Recharts dashboards + Experiment drawer + RFC-4180 CSV export → `occt-import-js` STEP Worker + zero-vertex guard → Studio shell + `.github/workflows/deploy-pages.yml` + Playwright E2E.
  - *Gate:* Playwright runs an 8-hour shift at fast-forward in `< 2 s`, verifies non-zero throughput and valid CSV download, and `pnpm --filter @digitwin/web-studio build` passes.
- **Phase 3 — PLC Bridge & Tauri 2.0 (`@digitwin/plc-bridge`, `@digitwin/desktop-tauri`):** [docs/superpowers/plans/2026-12-03-phase-3-plc-bridge-and-tauri.md](docs/superpowers/plans/2026-12-03-phase-3-plc-bridge-and-tauri.md)
  - *7 tasks:* `TagTable` + single-flight scan + clamping + disconnect failsafe → safe AST `SoftPlcDriver` → Web Serial Modbus RTU CRC-16 → `127.0.0.1` authenticated WS bridge + `node-opcua` + `jsmodbus` → `st-ethernet-ip` + RSLogix CSV/L5X parser → Studio `PlcTagDrawer` → Tauri 2.0 desktop shell.
  - *Gate:* Automated `< 25 ms` loopback tests against in-process OPC-UA, Modbus TCP, and mock CIP controllers halt/resume conveyor motion cleanly; `cargo test` & `cargo check` pass on Windows.
- **Phase 4 — Optional Vision AI Importer (`@digitwin/vision-ai`):** [docs/superpowers/plans/2026-12-03-phase-4-vision-ai.md](docs/superpowers/plans/2026-12-03-phase-4-vision-ai.md)
  - *5 tasks:* `localStorage` BYOK `@google/genai` client + key redaction → resilient floorplan JSON extractor → aspect-correct 2-point metric scale calibration → video time-study + KS-ranked Normal/Lognormal/Weibull/Triangular MLE fitter → Studio BYOK drawer, calibration canvas & outlier scrubber.
  - *Gate:* Golden-fixture JSON sanitization tests pass and synthetic distribution parameter recovery stays within 5% error.

---

## 6. Non-Negotiable Architectural Invariants & Pitfalls

1. **Zero Simulation Logic or `setState` in React / `useFrame`:** DES runs strictly inside a Web Worker; 60 Hz poses (`Float32Array`, `POSE_STRIDE = 8`: `[entityId, x, y, z, rx, ry, rz, stateCode]`) update `<InstancedMesh>` via `PoseBufferStore` inside `useFrame` without triggering React renders; KPIs update Zustand at 10 Hz.
2. **Deterministic PRNG:** Always use `SeededRng` (`Mulberry32`) mapped to open interval `(0, 1)` so inverse-CDF quantiles never receive `0` or `1`. Never call `Math.random()` in DES or experimentation code.
3. **Protocol-Agnostic PLC Boundary:** DES nodes and 3D primitives only call `TagBusHook` (`readTag`/`writeTag`). Never import OPC-UA, Modbus, Web Serial, or CIP libraries into `@digitwin/des-core` or 3D components.
4. **STEP CAD Zero-Vertex Guard:** Run `occt-import-js` in `cad.worker.ts` (excluded from Vite `optimizeDeps`), and validate non-empty, finite vertex arrays (`FALLBACK_TO_GLB`) to avoid AWS VAMS #1734 crashes.
5. **Local WS Bridge Security:** Bind `PlcWsBridgeServer` strictly to `127.0.0.1` and enforce token authentication on upgrade.
6. **BYOK Secret Hygiene:** Persist Gemini API keys only in `localStorage` under `'digitwin.geminiApiKey'`; redact keys from errors and never serialize them into `.digitwin.json`.

---

## 7. Immediate Starting Instructions

1. Change directory to `C:\Users\funny\Documents\Codex\2026-12-03\digitwin`.
2. Ensure `pnpm` is available (`corepack enable pnpm` or use `corepack pnpm`).
3. Read [docs/superpowers/specs/2026-12-03-digitwin-design.md](docs/superpowers/specs/2026-12-03-digitwin-design.md) and [docs/superpowers/plans/2026-12-03-phase-1-des-core.md](docs/superpowers/plans/2026-12-03-phase-1-des-core.md).
4. Start **`superpowers:subagent-driven-development`** at **Phase 1, Task 1** (Monorepo Bootstrap, Event Min-Heap & Seeded PRNG).
5. Confirm explicitly with the user before running `git push -u origin main`.
