import type { PlcTagBinding, TagBusHook } from '@digitwin/des-core';

export type PlcValue = boolean | number;

export interface PlcDriver {
  readonly name: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  exchange(inputs: Record<string, PlcValue>, outputBindings: PlcTagBinding[]): Promise<Record<string, PlcValue>>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function coercePlcValue(dataType: PlcTagBinding['dataType'], raw: unknown): PlcValue {
  if (dataType === 'bool') {
    return Boolean(raw);
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) {
    return 0;
  }
  switch (dataType) {
    case 'int16':
      return clamp(Math.trunc(num), -32768, 32767);
    case 'int32':
      return clamp(Math.trunc(num), -2147483648, 2147483647);
    case 'float32':
      return Math.fround(num);
  }
}

export function defaultPlcValue(dataType: PlcTagBinding['dataType']): PlcValue {
  return dataType === 'bool' ? false : 0;
}

function targetKey(nodeId: string, property: string): string {
  return `${nodeId}\u0000${property}`;
}

export class TagTable implements TagBusHook {
  private readonly bindings: PlcTagBinding[];
  private readonly byTarget = new Map<string, PlcTagBinding>();
  private readonly values = new Map<string, PlcValue>();
  private inFlight = false;

  constructor(
    bindings: PlcTagBinding[],
    private readonly driver: PlcDriver,
  ) {
    this.bindings = bindings.map((binding) => ({ ...binding, simTarget: { ...binding.simTarget } }));
    for (const binding of this.bindings) {
      this.byTarget.set(targetKey(binding.simTarget.nodeId, binding.simTarget.property), binding);
      this.values.set(binding.id, defaultPlcValue(binding.dataType));
    }
  }

  getBindings(): readonly PlcTagBinding[] {
    return this.bindings;
  }

  getSnapshot(): Record<string, PlcValue> {
    const out: Record<string, PlcValue> = {};
    for (const [id, value] of this.values.entries()) {
      out[id] = value;
    }
    return out;
  }

  readTag(nodeId: string, property: string): PlcValue | undefined {
    const binding = this.byTarget.get(targetKey(nodeId, property));
    if (!binding) return undefined;
    return this.values.get(binding.id);
  }

  writeTag(nodeId: string, property: string, value: PlcValue): void {
    const binding = this.byTarget.get(targetKey(nodeId, property));
    if (!binding) return;
    this.values.set(binding.id, coercePlcValue(binding.dataType, value));
  }

  async tickScanCycle(): Promise<void> {
    if (this.inFlight) return;
    if (!this.driver.isConnected()) {
      this.handleDisconnect();
      return;
    }

    this.inFlight = true;
    try {
      const inputs: Record<string, PlcValue> = {};
      const outputs: PlcTagBinding[] = [];
      for (const binding of this.bindings) {
        if (binding.direction === 'input') {
          inputs[binding.id] = this.values.get(binding.id) ?? defaultPlcValue(binding.dataType);
        } else {
          outputs.push(binding);
        }
      }

      const nextOutputs = await this.driver.exchange(inputs, outputs);
      for (const binding of outputs) {
        if (Object.prototype.hasOwnProperty.call(nextOutputs, binding.id)) {
          this.values.set(binding.id, coercePlcValue(binding.dataType, nextOutputs[binding.id]));
        }
      }
    } catch {
      this.handleDisconnect();
    } finally {
      this.inFlight = false;
    }
  }

  handleDisconnect(): void {
    for (const binding of this.bindings) {
      if (binding.direction === 'output') {
        this.values.set(binding.id, defaultPlcValue(binding.dataType));
      }
    }
  }

  async disconnect(): Promise<void> {
    await this.driver.disconnect();
    this.handleDisconnect();
  }
}
