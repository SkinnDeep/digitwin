import { Controller, Tag } from 'st-ethernet-ip';
import type { PlcTagBinding } from '@digitwin/des-core';
import { parseRsLogixAddress } from './rslogixParser.js';
import { coercePlcValue, type PlcDriver, type PlcValue } from './tagTable.js';

export interface CipClientAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  readTag(address: string): Promise<PlcValue>;
  writeTag(address: string, value: PlcValue): Promise<void>;
}

export interface EthernetIpDriverOptions {
  host: string;
  slot?: number;
  inputAddresses?: Record<string, string>;
  clientFactory?: () => CipClientAdapter;
}

function createDefaultCipClient(host: string, slot: number): CipClientAdapter {
  const controller = new Controller();
  const makeTag = (address: string) => {
    const parsed = parseRsLogixAddress(address);
    const localName =
      parsed.scope === 'program' && parsed.programName
        ? address.slice(`Program:${parsed.programName}.`.length)
        : address;
    return new Tag(localName, parsed.scope === 'program' ? parsed.programName : null);
  };

  return {
    async connect() {
      await controller.connect(host, slot);
    },
    async disconnect() {
      controller.destroy();
    },
    async readTag(address: string): Promise<PlcValue> {
      const tag = makeTag(address);
      await controller.readTag(tag);
      return (tag.value as PlcValue) ?? false;
    },
    async writeTag(address: string, value: PlcValue): Promise<void> {
      const tag = makeTag(address);
      tag.value = value;
      await controller.writeTag(tag);
    },
  };
}

export class EthernetIpDriver implements PlcDriver {
  readonly name = 'ethernet-ip-cip';
  private client: CipClientAdapter | null = null;

  constructor(private readonly options: EthernetIpDriverOptions) {}

  async connect(): Promise<void> {
    if (this.client) return;
    const client = this.options.clientFactory
      ? this.options.clientFactory()
      : createDefaultCipClient(this.options.host, this.options.slot ?? 0);
    await client.connect();
    this.client = client;
  }

  async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client) {
      await client.disconnect();
    }
  }

  isConnected(): boolean {
    return this.client !== null;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    const client = this.client;
    if (!client) {
      throw new Error('EthernetIpDriver is not connected');
    }

    for (const [key, value] of Object.entries(inputs)) {
      const address = this.options.inputAddresses?.[key] ?? key;
      await client.writeTag(address, value);
    }

    const outputs: Record<string, PlcValue> = {};
    for (const binding of outputBindings) {
      const raw = await client.readTag(binding.address);
      outputs[binding.id] = coercePlcValue(binding.dataType, raw);
    }

    return outputs;
  }
}
