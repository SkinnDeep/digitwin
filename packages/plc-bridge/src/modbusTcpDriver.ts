import net from 'node:net';
import jsmodbus, { type ModbusTcpClient } from 'jsmodbus';
import type { PlcTagBinding } from '@digitwin/des-core';
import { coercePlcValue, type PlcDriver, type PlcValue } from './tagTable.js';

export interface ModbusTcpDriverOptions {
  host: string;
  port: number;
  unitId?: number;
  timeoutMs?: number;
  inputBindings?: readonly PlcTagBinding[];
}

function parseModbusOffset(binding: Pick<PlcTagBinding, 'id' | 'address' | 'dataType' | 'protocolMeta'>): { registerType: 'coil' | 'holding'; offset: number } {
  const numeric = Number(binding.address);
  if (!/^\d+$/.test(binding.address) || !Number.isSafeInteger(numeric) || numeric > 65535) {
    throw new Error(`Invalid Modbus TCP address '${binding.address}' for tag '${binding.id}'`);
  }
  const metaType = binding.protocolMeta?.registerType;
  if (metaType === 'coil') {
    return { registerType: 'coil', offset: numeric >= 1 && numeric <= 9999 ? numeric - 1 : numeric };
  }
  if (metaType === 'holding' || numeric >= 40001) {
    return { registerType: 'holding', offset: numeric >= 40001 ? numeric - 40001 : numeric };
  }
  if (binding.dataType === 'bool') {
    return { registerType: 'coil', offset: numeric >= 1 ? numeric - 1 : numeric };
  }
  return { registerType: 'holding', offset: numeric };
}

export class ModbusTcpDriver implements PlcDriver {
  readonly name = 'modbus-tcp';
  private socket: net.Socket | null = null;
  private client: ModbusTcpClient | null = null;

  constructor(private readonly options: ModbusTcpDriverOptions) {}

  async connect(): Promise<void> {
    if (this.client && this.socket && !this.socket.destroyed) return;
    const socket = new net.Socket();
    const client = new jsmodbus.client.TCP(socket, this.options.unitId ?? 1, this.options.timeoutMs ?? 500);

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        socket.removeListener('connect', onConnect);
        reject(err);
      };
      const onConnect = () => {
        socket.removeListener('error', onError);
        resolve();
      };
      socket.once('error', onError);
      socket.once('connect', onConnect);
      socket.connect({ host: this.options.host, port: this.options.port });
    });

    this.socket = socket;
    this.client = client;
  }

  async disconnect(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    this.client = null;
    if (socket && !socket.destroyed) {
      await new Promise<void>((resolve) => {
        socket.once('close', () => resolve());
        socket.destroy();
      });
    }
  }

  isConnected(): boolean {
    return this.client !== null && this.socket !== null && !this.socket.destroyed;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    const client = this.client;
    if (!client || !this.isConnected()) {
      throw new Error('ModbusTcpDriver is not connected');
    }

    for (const [id, value] of Object.entries(inputs)) {
      const binding = this.options.inputBindings?.find(item => item.direction === 'input' && item.id === id) ??
        { id, address: id, dataType: typeof value === 'boolean' ? 'bool' as const : 'int16' as const };
      const { registerType, offset } = parseModbusOffset(binding);
      const raw = coercePlcValue(binding.dataType, value);
      if (registerType === 'coil') {
        await client.writeSingleCoil(offset, Boolean(raw));
      } else if (binding.dataType === 'float32' || binding.dataType === 'int32') {
        const buffer = new ArrayBuffer(4);
        const view = new DataView(buffer);
        if (binding.dataType === 'float32') view.setFloat32(0, Number(raw), false);
        else view.setInt32(0, Number(raw), false);
        await client.writeMultipleRegisters(offset, [view.getUint16(0, false), view.getUint16(2, false)]);
      } else {
        await client.writeSingleRegister(offset, Number(raw) & 0xffff);
      }
    }
    const outputs: Record<string, PlcValue> = {};
    for (const binding of outputBindings) {
      const { registerType, offset } = parseModbusOffset(binding);
      if (registerType === 'coil') {
        const res = await client.readCoils(offset, 1);
        outputs[binding.id] = Boolean(res.response.body.valuesAsArray[0]);
      } else {
        const count = binding.dataType === 'int32' || binding.dataType === 'float32' ? 2 : 1;
        const res = await client.readHoldingRegisters(offset, count);
        const words = res.response.body.valuesAsArray;
        const buf = new ArrayBuffer(count * 2);
        const view = new DataView(buf);
        for (let i = 0; i < count; i++) {
          view.setUint16(i * 2, words[i] ?? 0, false);
        }
        let value: number;
        if (binding.dataType === 'float32') {
          value = view.getFloat32(0, false);
        } else if (binding.dataType === 'int32') {
          value = view.getInt32(0, false);
        } else {
          value = view.getInt16(0, false);
        }
        outputs[binding.id] = coercePlcValue(binding.dataType, value);
      }
    }

    return outputs;
  }
}
