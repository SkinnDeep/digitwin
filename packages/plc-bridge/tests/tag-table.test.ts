import { describe, expect, it } from 'vitest';
import { TagTable, type PlcDriver } from '../src/tagTable.js';
import type { PlcTagBinding } from '@digitwin/des-core';

describe('TagTable', () => {
  const bindings: PlcTagBinding[] = [
    { id: 'pe', direction: 'input', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'photoeyeExit' }, address: 'ns=2;s=PE' },
    { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'ns=2;s=Run' },
    { id: 'spd', direction: 'output', dataType: 'int16', simTarget: { nodeId: 'c1', property: 'speedSp' }, address: '40001' },
    { id: 'flt', direction: 'output', dataType: 'float32', simTarget: { nodeId: 'c1', property: 'rateSp' }, address: '40002' },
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
        return { run: !inputs.pe, spd: 99999, flt: Number.NaN };
      },
    };
    const table = new TagTable(bindings, driver);
    table.writeTag('c1', 'photoeyeExit', true);
    await Promise.all([table.tickScanCycle(), table.tickScanCycle()]);
    expect(calls).toBe(1); // single-flight prevented overlap
    expect(table.readTag('c1', 'runCmd')).toBe(false);
    expect(table.readTag('c1', 'speedSp')).toBe(32767); // int16 clamped
    expect(table.readTag('c1', 'rateSp')).toBe(0); // NaN float32 coerced to 0

    table.writeTag('c1', 'photoeyeExit', false);
    await table.tickScanCycle();
    expect(table.readTag('c1', 'runCmd')).toBe(true);

    connected = false;
    table.handleDisconnect();
    expect(table.readTag('c1', 'runCmd')).toBe(false);
    expect(table.readTag('c1', 'speedSp')).toBe(0);
    expect(table.readTag('c1', 'rateSp')).toBe(0);
  });
});
