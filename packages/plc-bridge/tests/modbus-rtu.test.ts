import { describe, expect, it } from 'vitest';
import {
  buildReadHoldingRegistersFrame,
  buildWriteSingleCoilFrame,
  crc16Modbus,
  WebSerialModbusRtuDriver,
} from '../src/modbusRtu.js';

describe('Modbus RTU CRC-16 & WebSerialModbusRtuDriver', () => {
  it('computes standard Modbus CRC-16 and exchanges frames over mock SerialByteStream', async () => {
    const req = buildReadHoldingRegistersFrame(1, 0x0000, 2); // 01 03 00 00 00 02 C4 0B
    expect(Array.from(req)).toEqual([0x01, 0x03, 0x00, 0x00, 0x00, 0x02, 0xc4, 0x0b]);

    const coilReq = buildWriteSingleCoilFrame(1, 0x0005, true); // 01 05 00 05 FF 00 9C 3B
    expect(Array.from(coilReq)).toEqual([0x01, 0x05, 0x00, 0x05, 0xff, 0x00, 0x9c, 0x3b]);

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
      {
        id: 'reg0',
        direction: 'output',
        dataType: 'int16',
        simTarget: { nodeId: 'c1', property: 'spd' },
        address: '40001',
        protocolMeta: { registerType: 'holding' },
      },
    ]);
    expect(res.reg0).toBe(42);
    await driver.disconnect();
  });

  it('rejects truncated or CRC-corrupted Modbus RTU responses', async () => {
    const driver = new WebSerialModbusRtuDriver({
      unitId: 1,
      streamFactory: async () => ({
        async write() {},
        async read() { return new Uint8Array([0x01, 0x03, 0x02, 0x00, 0x01, 0x00, 0x00]); },
        async close() {},
      }),
    });
    await driver.connect();
    await expect(
      driver.exchange({}, [
        {
          id: 'reg0',
          direction: 'output',
          dataType: 'int16',
          simTarget: { nodeId: 'c1', property: 'spd' },
          address: '40001',
        },
      ]),
    ).rejects.toThrow(/CRC/i);
  });
});
