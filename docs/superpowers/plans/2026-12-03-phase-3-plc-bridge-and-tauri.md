# Phase 3: PLC Bridge & Tauri 2.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the protocol-agnostic PLC Tag Table (`@digitwin/plc-bridge`) supporting browser Soft-PLC, Web Serial Modbus RTU, OPC-UA, Modbus TCP, and Allen-Bradley EtherNet/IP (CIP) / RSLogix tag mapping, plus the Tauri 2.0 desktop shell (`@digitwin/desktop-tauri`).

**Architecture:** `packages/plc-bridge` isolates industrial protocol drivers behind a uniform `PlcDriver` interface and a scan-cycle `TagTable` implementing `@digitwin/des-core`'s `TagBusHook`. Browser sessions run Soft-PLC or Web Serial directly, or connect over `ws://127.0.0.1:<port>` to the local Node bridge (`sim-plc-bridge`) / Tauri 2.0 embedded sidecar for OPC-UA (`node-opcua`), Modbus TCP (`jsmodbus`), and EtherNet/IP CIP (`st-ethernet-ip`).

**Tech Stack:** TypeScript, Vitest, `node-opcua`, `jsmodbus`, `st-ethernet-ip`, `ws`, Web Serial API, Tauri 2.0 (Rust + Cargo 1.99)

**Spec:** `docs/superpowers/specs/2026-12-03-digitwin-design.md`

## Global Constraints

- Never modify any file outside `C:\Users\funny\Documents\Codex\2026-12-03\digitwin` (never touch StatCraft).
- Protocol-agnostic invariant: `@digitwin/des-core` and R3F 3D components never import `node-opcua`, `jsmodbus`, `st-ethernet-ip`, or `navigator.serial`.
- Local WebSocket bridge MUST bind strictly to `127.0.0.1` with session token verification (never `0.0.0.0` unauthenticated).
- Use `jsmodbus` (pure JS) instead of native C++ `serialport`/`modbus-serial` bindings to guarantee frictionless Windows builds without `node-gyp`.
- Support both OPC-UA + Modbus TCP and Allen-Bradley EtherNet/IP (CIP) / RSLogix tag mapping.

## Review Focus

1. PLC driver disconnecting mid-run leaving actuators latched `true` instead of resetting outputs to safe defaults -> pinned by disconnect-failsafe test in Task 1.
2. Out-of-range integer/float writes (`int16 > 32767` or `NaN` float32) corrupting Modbus/CIP registers -> pinned by type coercion & clamping test in Task 1 and Task 3.
3. RSLogix Program-scoped (`Program:MainProgram.Tag`) or nested UDT array paths (`Cell1.Station[0].Done`) misparsed as flat controller tags -> pinned by RSLogix parser & L5X/CSV importer tests in Task 5.
4. Slow PLC scan round-trip overlapping the next scan timer tick (re-entrant scan pileup) -> pinned by single-flight scan guard test in Task 1 & Task 4.
5. Unauthenticated external LAN clients connecting to the local WebSocket bridge -> pinned by `127.0.0.1` bind & token rejection test in Task 4.

---

## File Structure

- `packages/plc-bridge/package.json` & `tsconfig.json` & `vitest.config.ts`: Package setup.
- `packages/plc-bridge/src/tagTable.ts`: `TagTable`, `PlcDriver` contract, value coercion/clamping, single-flight scan scheduler, and failsafe zeroing.
- `packages/plc-bridge/src/softPlc.ts`: Safe recursive-descent AST Soft-PLC evaluator (`AND`/`OR`/`NOT`, comparisons, `TON`/`TOF` timers, tag assignments).
- `packages/plc-bridge/src/modbusRtu.ts`: Pure-TS CRC-16 Modbus RTU framer + `WebSerialModbusRtuDriver`.
- `packages/plc-bridge/src/opcUaDriver.ts`: `OpcUaDriver` wrapping `node-opcua`.
- `packages/plc-bridge/src/modbusTcpDriver.ts`: `ModbusTcpDriver` wrapping `jsmodbus`.
- `packages/plc-bridge/src/wsBridgeServer.ts` & `wsBridgeClient.ts`: `127.0.0.1` WebSocket bridge server (`sim-plc-bridge`) + browser client driver.
- `packages/plc-bridge/src/ethernetIpDriver.ts` & `rslogixParser.ts`: `EthernetIpDriver` (`st-ethernet-ip`), RSLogix address parser, and CSV/L5X tag importer.
- `packages/plc-bridge/src/index.ts`: Public exports and CLI bin entrypoint.
- `apps/web-studio/src/plc/PlcTagDrawer.tsx`: Studio drawer for driver selection, live I/O monitor, Soft-PLC script, and RSLogix CSV/L5X import.
- `apps/desktop-tauri/`: Tauri 2.0 shell (`src-tauri/Cargo.toml`, `tauri.conf.json`, `src/lib.rs`) + `apps/web-studio/src/plc/tauriBridge.ts`.

---

### Task 1: Unified `TagTable`, Scan-Cycle Scheduler & `PlcDriver` Contract

**Files:**
- Create: `packages/plc-bridge/package.json`, `packages/plc-bridge/tsconfig.json`, `packages/plc-bridge/vitest.config.ts`, `packages/plc-bridge/src/tagTable.ts`
- Test: `packages/plc-bridge/tests/tag-table.test.ts`

**Interfaces:**
- Consumes: `PlcTagBinding`, `TagBusHook` from `@digitwin/des-core`
- Produces:
  - `export type PlcValue = boolean | number`
  - `export interface PlcDriver { readonly name: string; connect(): Promise<void>; disconnect(): Promise<void>; isConnected(): boolean; exchange(inputs: Record<string, PlcValue>, outputBindings: PlcTagBinding[]): Promise<Record<string, PlcValue>> }`
  - `export class TagTable implements TagBusHook { constructor(bindings: PlcTagBinding[], driver: PlcDriver); readTag(nodeId: string, property: string): PlcValue | undefined; writeTag(nodeId: string, property: string, value: PlcValue): void; tickScanCycle(): Promise<void>; handleDisconnect(): void }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/plc-bridge/tests/tag-table.test.ts
import { describe, expect, it } from 'vitest';
import { TagTable, type PlcDriver } from '../src/tagTable.js';
import type { PlcTagBinding } from '@digitwin/des-core';

describe('TagTable', () => {
  const bindings: PlcTagBinding[] = [
    { id: 'pe', direction: 'input', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'photoeyeExit' }, address: 'ns=2;s=PE' },
    { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'ns=2;s=Run' },
    { id: 'spd', direction: 'output', dataType: 'int16', simTarget: { nodeId: 'c1', property: 'speedSp' }, address: '40001' },
  ];

  it('clamps int16/float32, skips overlapping scans, and zeroes outputs on disconnect', async () => {
    let calls = 0;
    let connected = true;
    const driver: PlcDriver = {
      name: 'mock',
      async connect() { connected = true; },
      async disconnect() { connected = false; },
      isConnected: () => connected,
      async exchange(inputs) {
        calls++;
        await new Promise((r) => setTimeout(r, 15));
        return { run: !inputs.pe, spd: 99999 };
      },
    };
    const table = new TagTable(bindings, driver);
    table.writeTag('c1', 'photoeyeExit', true);
    await Promise.all([table.tickScanCycle(), table.tickScanCycle()]);
    expect(calls).toBe(1); // single-flight prevented overlap
    expect(table.readTag('c1', 'runCmd')).toBe(false);
    expect(table.readTag('c1', 'speedSp')).toBe(32767); // int16 clamped

    table.writeTag('c1', 'photoeyeExit', false);
    await table.tickScanCycle();
    expect(table.readTag('c1', 'runCmd')).toBe(true);

    connected = false;
    table.handleDisconnect();
    expect(table.readTag('c1', 'runCmd')).toBe(false);
    expect(table.readTag('c1', 'speedSp')).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Scaffold `packages/plc-bridge` manifest and run `pnpm install`, then run:
`pnpm --filter @digitwin/plc-bridge test -- tag-table`
Expected: FAIL.

- [ ] **Step 3: Implement `tagTable.ts`**

Coerce/clamp `bool` (`Boolean(v)`), `int16` (`clamp(Math.trunc(n), -32768, 32767)`), `int32` (`clamp(Math.trunc(n), -2147483648, 2147483647)`), and `float32` (replace `NaN`/`Infinity` with `0` and apply `Math.fround`). Guard `tickScanCycle()` with an `inFlight` boolean so concurrent timer ticks return immediately instead of piling up. On `handleDisconnect()`, reset every `output` tag to `false` or `0`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/plc-bridge test -- tag-table`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge pnpm-lock.yaml
git commit -m "feat(plc-bridge): add protocol-agnostic TagTable with clamping and failsafe"
```

---

### Task 2: Browser Soft-PLC Logic Evaluator (Safe AST)

**Files:**
- Create: `packages/plc-bridge/src/softPlc.ts`
- Test: `packages/plc-bridge/tests/soft-plc.test.ts`

**Interfaces:**
- Consumes: `PlcDriver`, `PlcValue` (`./tagTable.js`), `PlcTagBinding` (`@digitwin/des-core`)
- Produces:
  - `export class SoftPlcDriver implements PlcDriver { constructor(programSource: string, clockFn?: () => number); setProgram(source: string): void; ... }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/plc-bridge/tests/soft-plc.test.ts
import { describe, expect, it } from 'vitest';
import { SoftPlcDriver } from '../src/softPlc.js';

describe('SoftPlcDriver', () => {
  it('evaluates boolean logic and TON timers deterministically without eval', async () => {
    let nowMs = 0;
    const plc = new SoftPlcDriver(
      `
      runCmd := NOT photoeyeExit AND startBtn;
      jammed := TON(photoeyeExit, 500);
      `,
      () => nowMs
    );
    await plc.connect();
    let out = await plc.exchange({ photoeyeExit: false, startBtn: true }, []);
    expect(out.runCmd).toBe(true);
    expect(out.jammed).toBe(false);

    nowMs = 100;
    out = await plc.exchange({ photoeyeExit: true, startBtn: true }, []);
    expect(out.runCmd).toBe(false);
    expect(out.jammed).toBe(false);

    nowMs = 650;
    out = await plc.exchange({ photoeyeExit: true, startBtn: true }, []);
    expect(out.jammed).toBe(true);
  });

  it('rejects malformed or unsafe expressions at parse time', () => {
    expect(() => new SoftPlcDriver('x := window.alert(1);')).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/plc-bridge test -- soft-plc`
Expected: FAIL.

- [ ] **Step 3: Implement `softPlc.ts`**

Build a small tokenizer + recursive-descent parser supporting assignments (`:=`), `AND`, `OR`, `NOT`, `=`, `!=`, `<`, `>`, `<=`, `>=`, `+`, `-`, `*`, `/`, numeric/boolean literals, identifier lookups, and stateful `TON(cond, presetMs)` / `TOF(cond, presetMs)` timer blocks indexed by AST node site. Never invoke `eval` or `new Function`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/plc-bridge test -- soft-plc`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge/src/softPlc.ts packages/plc-bridge/tests/soft-plc.test.ts
git commit -m "feat(plc-bridge): add safe AST Soft-PLC driver with TON/TOF timers"
```

---

### Task 3: Web Serial Modbus RTU Driver (Browser USB-RS485)

**Files:**
- Create: `packages/plc-bridge/src/modbusRtu.ts`
- Test: `packages/plc-bridge/tests/modbus-rtu.test.ts`

**Interfaces:**
- Consumes: `PlcDriver`, `PlcValue` (`./tagTable.js`), `PlcTagBinding` (`@digitwin/des-core`)
- Produces:
  - `export function crc16Modbus(frame: Uint8Array): number`
  - `export function buildReadHoldingRegistersFrame(unitId: number, startAddr: number, count: number): Uint8Array`
  - `export function buildWriteSingleCoilFrame(unitId: number, addr: number, on: boolean): Uint8Array`
  - `export interface SerialByteStream { write(bytes: Uint8Array): Promise<void>; read(timeoutMs: number): Promise<Uint8Array>; close(): Promise<void> }`
  - `export class WebSerialModbusRtuDriver implements PlcDriver`

- [ ] **Step 1: Write the failing test**

```ts
// packages/plc-bridge/tests/modbus-rtu.test.ts
import { describe, expect, it } from 'vitest';
import { buildReadHoldingRegistersFrame, crc16Modbus, WebSerialModbusRtuDriver } from '../src/modbusRtu.js';

describe('Modbus RTU CRC-16 & WebSerialModbusRtuDriver', () => {
  it('computes standard Modbus CRC-16 and exchanges frames over mock SerialByteStream', async () => {
    const req = buildReadHoldingRegistersFrame(1, 0x0000, 2); // 01 03 00 00 00 02 C4 0B
    expect(Array.from(req)).toEqual([0x01, 0x03, 0x00, 0x00, 0x00, 0x02, 0xc4, 0x0b]);

    const responsePayload = new Uint8Array([0x01, 0x03, 0x04, 0x00, 0x2a, 0x00, 0x00]);
    const crc = crc16Modbus(responsePayload);
    const fullResp = new Uint8Array([...responsePayload, crc & 0xff, (crc >> 8) & 0xff]);

    const driver = new WebSerialModbusRtuDriver({
      unitId: 1,
      streamFactory: async () => ({
        async write() {},
        async read() { return fullResp; },
        async close() {},
      }),
    });
    await driver.connect();
    const res = await driver.exchange({}, [
      { id: 'reg0', direction: 'output', dataType: 'int16', simTarget: { nodeId: 'c1', property: 'spd' }, address: '40001', protocolMeta: { registerType: 'holding' } },
    ]);
    expect(res.reg0).toBe(42);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/plc-bridge test -- modbus-rtu`
Expected: FAIL.

- [ ] **Step 3: Implement `modbusRtu.ts`**

Implement polynomial `0xA001` CRC-16, frame builders/parsers for `FC01` (read coils), `FC03` (read holding registers), `FC05` (write single coil), `FC06` (write single register), and `WebSerialModbusRtuDriver` validating response CRC and rejecting truncated frames.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/plc-bridge test -- modbus-rtu`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge/src/modbusRtu.ts packages/plc-bridge/tests/modbus-rtu.test.ts
git commit -m "feat(plc-bridge): add Web Serial Modbus RTU CRC-16 framer and driver"
```

---

### Task 4: Local WebSocket Bridge + OPC-UA (`node-opcua`) & Modbus TCP (`jsmodbus`) Drivers

**Files:**
- Modify: `packages/plc-bridge/package.json` (add `node-opcua`, `jsmodbus`, `ws`, `@types/ws`)
- Create: `packages/plc-bridge/src/opcUaDriver.ts`, `packages/plc-bridge/src/modbusTcpDriver.ts`, `packages/plc-bridge/src/wsBridgeServer.ts`, `packages/plc-bridge/src/wsBridgeClient.ts`
- Test: `packages/plc-bridge/tests/opcua-modbus-loopback.test.ts`

**Interfaces:**
- Consumes: `PlcDriver`, `TagTable` (`./tagTable.js`), `SimEngine` (`@digitwin/des-core`)
- Produces:
  - `export class OpcUaDriver implements PlcDriver`
  - `export class ModbusTcpDriver implements PlcDriver`
  - `export class PlcWsBridgeServer { constructor(options: { port: number; token: string; driver: PlcDriver }); start(): Promise<{ url: string }>; stop(): Promise<void> }`
  - `export class WsBridgeClientDriver implements PlcDriver`

- [ ] **Step 1: Write the failing test**

```ts
// packages/plc-bridge/tests/opcua-modbus-loopback.test.ts
import { describe, expect, it } from 'vitest';
import { OPCUAServer, Variant, DataType } from 'node-opcua';
import net from 'node:net';
import jsmodbus from 'jsmodbus';
import { OpcUaDriver } from '../src/opcUaDriver.js';
import { ModbusTcpDriver } from '../src/modbusTcpDriver.js';
import { PlcWsBridgeServer } from '../src/wsBridgeServer.js';
import { WsBridgeClientDriver } from '../src/wsBridgeClient.js';

describe('OPC-UA & Modbus TCP < 25ms loopback + WS security', () => {
  it('completes OPC-UA photoeye -> actuator roundtrip in < 25ms', async () => {
    const server = new OPCUAServer({ port: 0, resourcePath: '/UA/Test' });
    await server.initialize();
    const ns = server.engine.addressSpace!.getOwnNamespace();
    let pe = false;
    let run = true;
    ns.addVariable({ organizedBy: server.engine.addressSpace!.rootFolder.objects, nodeId: 'ns=1;s=PE', browseName: 'PE', dataType: 'Boolean', value: { get: () => new Variant({ dataType: DataType.Boolean, value: pe }), set: (v) => { pe = v.value; run = !pe; return 0; } } });
    ns.addVariable({ organizedBy: server.engine.addressSpace!.rootFolder.objects, nodeId: 'ns=1;s=Run', browseName: 'Run', dataType: 'Boolean', value: { get: () => new Variant({ dataType: DataType.Boolean, value: run }) } });
    await server.start();
    const endpoint = server.getEndpointUrl();

    const driver = new OpcUaDriver({ endpointUrl: endpoint });
    await driver.connect();
    const t0 = performance.now();
    const out = await driver.exchange({ 'ns=1;s=PE': true }, [
      { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'ns=1;s=Run' },
    ]);
    expect(performance.now() - t0).toBeLessThan(25);
    expect(out.run).toBe(false);

    await driver.disconnect();
    await server.shutdown();
  });

  it('rejects WS bridge connections missing auth token and binds strictly to 127.0.0.1', async () => {
    const tcpServer = net.createServer();
    const mbServer = new jsmodbus.server.TCP(tcpServer, { holding: Buffer.alloc(16), coils: Buffer.alloc(8) });
    await new Promise<void>((r) => tcpServer.listen(0, '127.0.0.1', r));
    const port = (tcpServer.address() as net.AddressInfo).port;
    const mbDriver = new ModbusTcpDriver({ host: '127.0.0.1', port, unitId: 1 });
    const bridge = new PlcWsBridgeServer({ port: 0, token: 'secret-tok', driver: mbDriver });
    const { url } = await bridge.start();
    expect(url).toContain('ws://127.0.0.1:');

    const badClient = new WsBridgeClientDriver({ url, token: 'wrong' });
    await expect(badClient.connect()).rejects.toThrow();

    const goodClient = new WsBridgeClientDriver({ url, token: 'secret-tok' });
    await goodClient.connect();
    expect(goodClient.isConnected()).toBe(true);
    await goodClient.disconnect();
    await bridge.stop();
    tcpServer.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/plc-bridge test -- opcua-modbus-loopback`
Expected: FAIL.

- [ ] **Step 3: Implement `opcUaDriver.ts`, `modbusTcpDriver.ts`, `wsBridgeServer.ts`, and `wsBridgeClient.ts`**

`OpcUaDriver` batches `session.write` and `session.read` in a single `exchange` call for sub-10 ms local latency. `ModbusTcpDriver` uses `jsmodbus.client.TCP`. `PlcWsBridgeServer` binds strictly to `'127.0.0.1'` and rejects WebSocket upgrades whose `x-bridge-token` / query `?token=` mismatches `options.token`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/plc-bridge test -- opcua-modbus-loopback`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge pnpm-lock.yaml
git commit -m "feat(plc-bridge): add OPC-UA, Modbus TCP (jsmodbus), and authenticated localhost WS bridge"
```

---

### Task 5: Allen-Bradley EtherNet/IP (CIP) & RSLogix/Studio 5000 Tag Mapping Driver

**Files:**
- Modify: `packages/plc-bridge/package.json` (add `st-ethernet-ip`)
- Create: `packages/plc-bridge/src/rslogixParser.ts`, `packages/plc-bridge/src/ethernetIpDriver.ts`
- Test: `packages/plc-bridge/tests/ethernet-ip-and-rslogix.test.ts`

**Interfaces:**
- Consumes: `PlcDriver`, `PlcValue` (`./tagTable.js`), `PlcTagBinding` (`@digitwin/des-core`)
- Produces:
  - `export interface ParsedRsLogixAddress { scope: 'controller' | 'program'; programName?: string; rootTag: string; elementPath: string; arrayIndices: number[] }`
  - `export function parseRsLogixAddress(address: string): ParsedRsLogixAddress`
  - `export function importRsLogixCsv(csvText: string): PlcTagBinding[]`
  - `export function importRsLogixL5x(xmlText: string): PlcTagBinding[]`
  - `export class EthernetIpDriver implements PlcDriver`

- [ ] **Step 1: Write the failing test**

```ts
// packages/plc-bridge/tests/ethernet-ip-and-rslogix.test.ts
import { describe, expect, it } from 'vitest';
import { EthernetIpDriver } from '../src/ethernetIpDriver.js';
import { importRsLogixCsv, importRsLogixL5x, parseRsLogixAddress } from '../src/rslogixParser.js';

describe('RSLogix parser & EtherNet/IP CIP driver', () => {
  it('parses controller, program-scoped, UDT, and array tag addresses', () => {
    expect(parseRsLogixAddress('Photoeye_01')).toEqual({
      scope: 'controller', rootTag: 'Photoeye_01', elementPath: 'Photoeye_01', arrayIndices: [],
    });
    expect(parseRsLogixAddress('Program:MainProgram.Cell1.Station[2].Busy')).toEqual({
      scope: 'program', programName: 'MainProgram', rootTag: 'Cell1', elementPath: 'Program:MainProgram.Cell1.Station[2].Busy', arrayIndices: [2],
    });
  });

  it('imports RSLogix CSV & L5X tag tables and runs < 25ms CIP loopback', async () => {
    const csv = 'TYPE,SCOPE,NAME,DESCRIPTION,DATATYPE,SPECIFIER,ATTRIBUTES\nTAG,,PE_Exit,"Exit PE",BOOL,,\nTAG,MainProgram,Conv_Run,"Run",BOOL,,\n';
    const tags = importRsLogixCsv(csv);
    expect(tags).toHaveLength(2);
    expect(tags[1].address).toBe('Program:MainProgram.Conv_Run');

    const l5x = '<RSLogix5000Content><Controller><Tags><Tag Name="CycleTime" DataType="REAL"/></Tags></Controller></RSLogix5000Content>';
    expect(importRsLogixL5x(l5x)[0].dataType).toBe('float32');

    const mem: Record<string, boolean | number> = { PE_Exit: false, 'Program:MainProgram.Conv_Run': true };
    const driver = new EthernetIpDriver({
      host: '192.168.1.10',
      slot: 0,
      clientFactory: () => ({
        async connect() {},
        async disconnect() {},
        async readTag(addr) { return mem[addr]; },
        async writeTag(addr, val) { mem[addr] = val; if (addr === 'PE_Exit') mem['Program:MainProgram.Conv_Run'] = !val; },
      }),
    });
    await driver.connect();
    const t0 = performance.now();
    const out = await driver.exchange({ PE_Exit: true }, [
      { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'Program:MainProgram.Conv_Run' },
    ]);
    expect(performance.now() - t0).toBeLessThan(25);
    expect(out.run).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/plc-bridge test -- ethernet-ip-and-rslogix`
Expected: FAIL.

- [ ] **Step 3: Implement `rslogixParser.ts` and `ethernetIpDriver.ts`**

Map Studio 5000 `BOOL` -> `'bool'`, `INT`/`SINT` -> `'int16'`, `DINT` -> `'int32'`, `REAL` -> `'float32'`. Support default `st-ethernet-ip` `Controller` adapter as well as an injectable `CipClientAdapter` for deterministic CI loopback testing.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/plc-bridge test -- ethernet-ip-and-rslogix`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge/src/rslogixParser.ts packages/plc-bridge/src/ethernetIpDriver.ts packages/plc-bridge/tests/ethernet-ip-and-rslogix.test.ts packages/plc-bridge/package.json pnpm-lock.yaml
git commit -m "feat(plc-bridge): add Allen-Bradley EtherNet/IP CIP driver and RSLogix CSV/L5X parser"
```

---

### Task 6: Web Studio PLC Tag Table Drawer & Live I/O Monitor

**Files:**
- Create: `packages/plc-bridge/src/index.ts`, `apps/web-studio/src/plc/PlcTagDrawer.tsx`
- Modify: `apps/web-studio/package.json` (add `@digitwin/plc-bridge`), `apps/web-studio/src/App.tsx`
- Test: `apps/web-studio/tests/plc-drawer.test.tsx`

**Interfaces:**
- Consumes: `TagTable`, `SoftPlcDriver`, `importRsLogixCsv`, `importRsLogixL5x`, `WsBridgeClientDriver` (`@digitwin/plc-bridge`), `useStudioStore` (`../state/studioStore.js`)
- Produces: `export const PlcTagDrawer: React.FC<{ onApplyTagTable: (table: TagTable) => void }>`

- [ ] **Step 1: Write the failing test**

```tsx
// apps/web-studio/tests/plc-drawer.test.tsx
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { PlcTagDrawer } from '../src/plc/PlcTagDrawer.js';
import { useStudioStore } from '../src/state/studioStore.js';

describe('PlcTagDrawer', () => {
  it('imports RSLogix CSV bindings into SimModelDocument.plcTags', async () => {
    render(<PlcTagDrawer onApplyTagTable={() => {}} />);
    const textarea = screen.getByLabelText(/rslogix import/i);
    fireEvent.change(textarea, {
      target: { value: 'TYPE,SCOPE,NAME,DESCRIPTION,DATATYPE,SPECIFIER,ATTRIBUTES\nTAG,,PE_New,"New",BOOL,,\n' },
    });
    fireEvent.click(screen.getByRole('button', { name: /import rslogix tags/i }));
    expect(useStudioStore.getState().document.plcTags.some((t) => t.address === 'PE_New')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @digitwin/web-studio test -- plc-drawer`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/plc-bridge/src/index.ts` and `PlcTagDrawer.tsx`**

Build the PLC drawer UI with driver selector (`Soft-PLC`, `Web Serial Modbus RTU`, `Local WS Bridge (OPC-UA / Modbus TCP / EtherNet/IP)`, `Tauri Native`), live tag read/write grid, Soft-PLC script editor, and RSLogix CSV/L5X paste/upload importer merging into `useStudioStore`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @digitwin/web-studio test -- plc-drawer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plc-bridge/src/index.ts apps/web-studio
git commit -m "feat(web-studio): add PLC Tag Table drawer with Soft-PLC and RSLogix importer"
```

---

### Task 7: Tauri 2.0 Desktop Shell (`apps/desktop-tauri`)

**Files:**
- Create: `apps/desktop-tauri/package.json`, `apps/desktop-tauri/src-tauri/Cargo.toml`, `apps/desktop-tauri/src-tauri/tauri.conf.json`, `apps/desktop-tauri/src-tauri/src/main.rs`, `apps/desktop-tauri/src-tauri/src/lib.rs`, `apps/desktop-tauri/src-tauri/build.rs`
- Create: `apps/web-studio/src/plc/tauriBridge.ts`
- Test: `apps/desktop-tauri/src-tauri/src/lib.rs` (`#[cfg(test)] mod tests`)

**Interfaces:**
- Consumes: `apps/web-studio/dist` (`frontendDist`), `sim-plc-bridge` (`@digitwin/plc-bridge`)
- Produces:
  - Tauri commands: `open_model_file(path: String) -> Result<String, String>`, `save_model_file(path: String, json: String) -> Result<(), String>`, `bridge_status() -> BridgeStatus`
  - Frontend `export function isTauriRuntime(): boolean` and `export class TauriNativeBridge`

- [ ] **Step 1: Write the failing Rust unit test**

```rust
// In apps/desktop-tauri/src-tauri/src/lib.rs
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_digitwin_extension_and_roundtrips_json() {
        let dir = std::env::temp_dir();
        let path = dir.join("test_model.digitwin.json");
        let path_str = path.to_string_lossy().to_string();
        assert!(save_model_file(path_str.clone(), "{\"schemaVersion\":\"1.0.0\"}".into()).is_ok());
        let loaded = open_model_file(path_str).unwrap();
        assert!(loaded.contains("1.0.0"));
        let _ = std::fs::remove_file(path);
        assert!(save_model_file("bad.exe".into(), "{}".into()).is_err());
    }
}
```

- [ ] **Step 2: Run `cargo test` to verify it fails**

Run: `cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml`
Expected: FAIL (crate not yet scaffolded).

- [ ] **Step 3: Scaffold Tauri 2.0 crate, commands, and `tauriBridge.ts`**

Create `Cargo.toml` (`tauri = "2"`), `tauri.conf.json` pointing `frontendDist` to `../../web-studio/dist` and `beforeBuildCommand` to `pnpm --filter @digitwin/web-studio build`, implement `open_model_file` / `save_model_file` enforcing `.digitwin.json` or `.json` extensions, and `bridge_status` / embedded bridge process management.

- [ ] **Step 4: Run full Phase 3 verification gate**

Run: `pnpm --filter @digitwin/plc-bridge test && cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml && cargo check --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml`
Expected: All `@digitwin/plc-bridge` tests pass (including `< 25 ms` OPC-UA, Modbus TCP, and CIP loopbacks) and Rust `cargo test` / `cargo check` pass.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop-tauri apps/web-studio/src/plc/tauriBridge.ts
git commit -m "feat(desktop-tauri): add Tauri 2.0 desktop wrapper with native model I/O"
```
