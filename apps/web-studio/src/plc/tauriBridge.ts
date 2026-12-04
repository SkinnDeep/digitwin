export interface BridgeStatus {
  running: boolean;
  bind_host: string;
  port: number;
}

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function getTauriInternals(): TauriInternals | undefined {
  const win = globalThis as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return win.__TAURI_INTERNALS__;
}

export function isTauriRuntime(): boolean {
  return typeof getTauriInternals()?.invoke === 'function';
}

export class TauriNativeBridge {
  private requireInvoke(): TauriInternals['invoke'] {
    const internals = getTauriInternals();
    if (!internals?.invoke) {
      throw new Error('Tauri native runtime is not available');
    }
    return internals.invoke;
  }

  openModelFile(path: string): Promise<string> {
    return this.requireInvoke()<string>('open_model_file', { path });
  }

  saveModelFile(path: string, json: string): Promise<void> {
    return this.requireInvoke()<void>('save_model_file', { path, json });
  }

  bridgeStatus(): Promise<BridgeStatus> {
    return this.requireInvoke()<BridgeStatus>('bridge_status');
  }

  startBridge(protocol: string, endpoint: string, token: string, port: number, modelJson: string): Promise<void> {
    return this.requireInvoke()<void>('start_bridge', { protocol, endpoint, token, port, modelJson });
  }

  stopBridge(): Promise<void> {
    return this.requireInvoke()<void>('stop_bridge');
  }
}
