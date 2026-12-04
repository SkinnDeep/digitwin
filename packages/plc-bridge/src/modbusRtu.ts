import type { PlcTagBinding } from '@digitwin/des-core';
import { coercePlcValue, type PlcDriver, type PlcValue } from './tagTable.js';

export interface SerialByteStream {
  write(bytes: Uint8Array): Promise<void>;
  read(timeoutMs: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface WebSerialModbusRtuOptions {
  unitId: number;
  baudRate?: number;
  timeoutMs?: number;
  streamFactory?: () => Promise<SerialByteStream>;
}

/**
 * Computes standard Modbus RTU CRC-16 (polynomial 0xA001, initial 0xFFFF).
 */
export function crc16Modbus(frame: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < frame.length; i++) {
    crc ^= frame[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >> 1) ^ 0xa001;
      } else {
        crc >>= 1;
      }
    }
  }
  return crc & 0xffff;
}

function appendCrc(payload: number[]): Uint8Array {
  const body = new Uint8Array(payload);
  const crc = crc16Modbus(body);
  const frame = new Uint8Array(payload.length + 2);
  frame.set(body, 0);
  frame[payload.length] = crc & 0xff;
  frame[payload.length + 1] = (crc >> 8) & 0xff;
  return frame;
}

export function buildReadCoilsFrame(unitId: number, startAddr: number, count: number): Uint8Array {
  return appendCrc([
    unitId & 0xff,
    0x01,
    (startAddr >> 8) & 0xff,
    startAddr & 0xff,
    (count >> 8) & 0xff,
    count & 0xff,
  ]);
}

export function buildReadHoldingRegistersFrame(unitId: number, startAddr: number, count: number): Uint8Array {
  return appendCrc([
    unitId & 0xff,
    0x03,
    (startAddr >> 8) & 0xff,
    startAddr & 0xff,
    (count >> 8) & 0xff,
    count & 0xff,
  ]);
}

export function buildWriteSingleCoilFrame(unitId: number, addr: number, on: boolean): Uint8Array {
  return appendCrc([
    unitId & 0xff,
    0x05,
    (addr >> 8) & 0xff,
    addr & 0xff,
    on ? 0xff : 0x00,
    0x00,
  ]);
}

export function buildWriteSingleRegisterFrame(unitId: number, addr: number, value16: number): Uint8Array {
  const clamped = value16 & 0xffff;
  return appendCrc([
    unitId & 0xff,
    0x06,
    (addr >> 8) & 0xff,
    addr & 0xff,
    (clamped >> 8) & 0xff,
    clamped & 0xff,
  ]);
}

export function verifyRtuResponseFrame(frame: Uint8Array, expectedUnitId: number, expectedFc: number): Uint8Array {
  if (frame.length < 5) {
    throw new Error(`Truncated Modbus RTU response (${frame.length} bytes)`);
  }
  const payload = frame.subarray(0, frame.length - 2);
  const expectedCrc = crc16Modbus(payload);
  const actualCrc = frame[frame.length - 2] | (frame[frame.length - 1] << 8);
  if (actualCrc !== expectedCrc) {
    throw new Error(`Modbus RTU CRC mismatch: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`);
  }
  if (frame[0] !== (expectedUnitId & 0xff)) {
    throw new Error(`Modbus RTU unit mismatch: expected ${expectedUnitId}, got ${frame[0]}`);
  }
  if ((frame[1] & 0x80) !== 0) {
    throw new Error(`Modbus RTU exception code 0x${frame[2].toString(16)} for FC 0x${expectedFc.toString(16)}`);
  }
  if (frame[1] !== expectedFc) {
    throw new Error(`Modbus RTU function code mismatch: expected 0x${expectedFc.toString(16)}, got 0x${frame[1].toString(16)}`);
  }
  return payload;
}

function parseModbusBinding(binding: PlcTagBinding): { registerType: 'coil' | 'holding'; offset: number } {
  const metaType = binding.protocolMeta?.registerType;
  const numeric = Number.parseInt(binding.address, 10);
  if (Number.isNaN(numeric) || numeric < 0) {
    throw new Error(`Invalid Modbus address '${binding.address}' for tag '${binding.id}'`);
  }
  if (metaType === 'coil') {
    return { registerType: 'coil', offset: numeric >= 1 && numeric <= 9999 ? numeric - 1 : numeric };
  }
  if (metaType === 'holding') {
    return { registerType: 'holding', offset: numeric >= 40001 ? numeric - 40001 : numeric };
  }
  if (numeric >= 40001) {
    return { registerType: 'holding', offset: numeric - 40001 };
  }
  if (binding.dataType === 'bool') {
    return { registerType: 'coil', offset: numeric >= 1 ? numeric - 1 : numeric };
  }
  return { registerType: 'holding', offset: numeric };
}

async function createBrowserWebSerialStream(baudRate: number): Promise<SerialByteStream> {
  const nav = globalThis.navigator as unknown as {
    serial?: {
      requestPort(): Promise<{
        open(opts: { baudRate: number }): Promise<void>;
        close(): Promise<void>;
        writable: WritableStream<Uint8Array> | null;
        readable: ReadableStream<Uint8Array> | null;
      }>;
    };
  };
  if (!nav?.serial) {
    throw new Error('Web Serial API (navigator.serial) is unavailable in this environment');
  }
  const port = await nav.serial.requestPort();
  await port.open({ baudRate });
  const writer = port.writable?.getWriter();
  const reader = port.readable?.getReader();
  if (!writer || !reader) {
    await port.close();
    throw new Error('Web Serial port did not expose readable/writable streams');
  }
  return {
    async write(bytes) {
      await writer.write(bytes);
    },
    async read(timeoutMs) {
      const timer = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Web Serial read timeout')), timeoutMs),
      );
      const result = await Promise.race([reader.read(), timer]);
      return result.value ?? new Uint8Array(0);
    },
    async close() {
      writer.releaseLock();
      reader.releaseLock();
      await port.close();
    },
  };
}

export class WebSerialModbusRtuDriver implements PlcDriver {
  readonly name = 'web-serial-modbus-rtu';
  private stream: SerialByteStream | null = null;
  private readonly timeoutMs: number;
  private readonly baudRate: number;

  constructor(private readonly options: WebSerialModbusRtuOptions) {
    this.timeoutMs = options.timeoutMs ?? 250;
    this.baudRate = options.baudRate ?? 9600;
  }

  async connect(): Promise<void> {
    if (this.stream) return;
    this.stream = this.options.streamFactory
      ? await this.options.streamFactory()
      : await createBrowserWebSerialStream(this.baudRate);
  }

  async disconnect(): Promise<void> {
    if (!this.stream) return;
    const current = this.stream;
    this.stream = null;
    await current.close();
  }

  isConnected(): boolean {
    return this.stream !== null;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    if (!this.stream) {
      throw new Error('WebSerialModbusRtuDriver is not connected');
    }

    const outputs: Record<string, PlcValue> = {};

    for (const binding of outputBindings) {
      const { registerType, offset } = parseModbusBinding(binding);
      if (registerType === 'coil') {
        const req = buildReadCoilsFrame(this.options.unitId, offset, 1);
        await this.stream.write(req);
        const resp = await this.stream.read(this.timeoutMs);
        const payload = verifyRtuResponseFrame(resp, this.options.unitId, 0x01);
        if (payload.length < 4) {
          throw new Error('Truncated Modbus RTU FC01 coil response');
        }
        outputs[binding.id] = (payload[3] & 0x01) !== 0;
      } else {
        const regCount = binding.dataType === 'int32' || binding.dataType === 'float32' ? 2 : 1;
        const req = buildReadHoldingRegistersFrame(this.options.unitId, offset, regCount);
        await this.stream.write(req);
        const resp = await this.stream.read(this.timeoutMs);
        const payload = verifyRtuResponseFrame(resp, this.options.unitId, 0x03);
        if (payload.length < 3 + regCount * 2) {
          throw new Error('Truncated Modbus RTU FC03 holding register response');
        }
        const view = new DataView(payload.buffer, payload.byteOffset + 3, regCount * 2);
        let rawValue: number;
        if (binding.dataType === 'float32') {
          rawValue = view.getFloat32(0, false);
        } else if (binding.dataType === 'int32') {
          rawValue = view.getInt32(0, false);
        } else {
          rawValue = view.getInt16(0, false);
        }
        outputs[binding.id] = coercePlcValue(binding.dataType, rawValue);
      }
    }

    // Write any numeric/boolean input tags mapped via unitId coils/registers if needed in future
    void inputs;
    return outputs;
  }
}
