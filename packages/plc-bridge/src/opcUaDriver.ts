import {
  AttributeIds,
  DataType,
  OPCUAClient,
  Variant,
  type ClientSession,
  type WriteValueOptions,
} from 'node-opcua';
import type { PlcTagBinding } from '@digitwin/des-core';
import { coercePlcValue, type PlcDriver, type PlcValue } from './tagTable.js';

export interface OpcUaDriverOptions {
  endpointUrl: string;
  inputAddresses?: Record<string, string>;
  inputBindings?: readonly PlcTagBinding[];
}

const dataTypes = { bool: DataType.Boolean, int16: DataType.Int16, int32: DataType.Int32, float32: DataType.Float };

function variantForValue(value: PlcValue, declaredType?: PlcTagBinding['dataType']): Variant {
  if (declaredType) {
    return new Variant({ dataType: dataTypes[declaredType], value: coercePlcValue(declaredType, value) });
  }
  if (typeof value === 'boolean') {
    return new Variant({ dataType: DataType.Boolean, value });
  }
  if (Number.isInteger(value) && value >= -32768 && value <= 32767) {
    return new Variant({ dataType: DataType.Int16, value });
  }
  return new Variant({ dataType: DataType.Float, value });
}

export class OpcUaDriver implements PlcDriver {
  readonly name = 'opc-ua';
  private client: OPCUAClient | null = null;
  private session: ClientSession | null = null;

  constructor(private readonly options: OpcUaDriverOptions) {}

  async connect(): Promise<void> {
    if (this.session) return;
    const client = OPCUAClient.create({ endpointMustExist: false });
    await client.connect(this.options.endpointUrl);
    const session = await client.createSession();
    this.client = client;
    this.session = session;
  }

  async disconnect(): Promise<void> {
    const session = this.session;
    const client = this.client;
    this.session = null;
    this.client = null;
    if (session) {
      await session.close();
    }
    if (client) {
      await client.disconnect();
    }
  }

  isConnected(): boolean {
    return this.session !== null;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    const session = this.session;
    if (!session) {
      throw new Error('OpcUaDriver is not connected');
    }

    const writeNodes: WriteValueOptions[] = [];
    for (const [key, value] of Object.entries(inputs)) {
      const binding = this.options.inputBindings?.find(item => item.direction === 'input' && item.id === key);
      const nodeId = binding?.address ?? this.options.inputAddresses?.[key] ?? key;
      writeNodes.push({
        nodeId,
        attributeId: AttributeIds.Value,
        value: { value: variantForValue(value, binding?.dataType) },
      });
    }

    if (writeNodes.length > 0) {
      const results = await session.write(writeNodes);
      const badIndex = results.findIndex(status => !status.isGood());
      if (badIndex >= 0) {
        throw new Error(`OPC-UA write failed for ${writeNodes[badIndex].nodeId}: ${results[badIndex].toString()}`);
      }
    }

    const outputs: Record<string, PlcValue> = {};
    if (outputBindings.length > 0) {
      const readNodes = outputBindings.map((binding) => ({
        nodeId: binding.address,
        attributeId: AttributeIds.Value,
      }));
      const dataValues = await session.read(readNodes);
      for (let i = 0; i < outputBindings.length; i++) {
        const binding = outputBindings[i];
        const raw = dataValues[i]?.value?.value;
        outputs[binding.id] = coercePlcValue(binding.dataType, raw);
      }
    }

    return outputs;
  }
}
