import type { PlcTagBinding } from '@digitwin/des-core';
import type { PlcDriver, PlcValue } from './tagTable.js';
import type { BridgeRpcRequest, BridgeRpcResponse } from './wsBridgeServer.js';

export interface WsBridgeClientOptions {
  url: string;
  token: string;
}

interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(event: string, listener: (ev: { data?: unknown }) => void): void;
  removeEventListener(event: string, listener: (ev: { data?: unknown }) => void): void;
}

async function openSocket(url: string, token: string): Promise<SocketLike> {
  const target = new URL(url);
  target.searchParams.set('token', token);

  if (typeof globalThis.WebSocket !== 'undefined') {
    const ws = new globalThis.WebSocket(target.toString());
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ws.removeEventListener('error', onError);
        resolve();
      };
      const onError = () => {
        ws.removeEventListener('open', onOpen);
        reject(new Error('WebSocket bridge connection rejected or failed'));
      };
      ws.addEventListener('open', onOpen, { once: true });
      ws.addEventListener('error', onError, { once: true });
    });
    return ws as unknown as SocketLike;
  }

  const { default: NodeWebSocket } = await import('ws');
  const ws = new NodeWebSocket(target.toString(), {
    headers: { 'x-bridge-token': token },
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
  return ws as unknown as SocketLike;
}

export class WsBridgeClientDriver implements PlcDriver {
  readonly name = 'ws-bridge-client';
  private socket: SocketLike | null = null;
  private nextId = 0;

  constructor(private readonly options: WsBridgeClientOptions) {}

  async connect(): Promise<void> {
    if (this.isConnected()) return;
    const socket = await openSocket(this.options.url, this.options.token);
    this.socket = socket;
    try {
      await this.request({ id: ++this.nextId, type: 'CONNECT' });
    } catch (error) {
      socket.close();
      this.socket = null;
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (!this.socket) return;
    try {
      await this.request({ id: ++this.nextId, type: 'DISCONNECT' });
    } catch {
      // ignore disconnect RPC errors
    } finally {
      this.socket?.close();
      this.socket = null;
    }
  }

  isConnected(): boolean {
    return this.socket?.readyState === 1;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    const resp = await this.request({
      id: ++this.nextId,
      type: 'EXCHANGE',
      inputs,
      outputBindings,
    });
    return resp.outputs ?? {};
  }

  private request(payload: BridgeRpcRequest): Promise<{ ok: true; outputs?: Record<string, PlcValue> }> {
    const socket = this.socket;
    if (!socket || socket.readyState !== 1) {
      return Promise.reject(new Error('WsBridgeClientDriver is not connected'));
    }

    return new Promise((resolve, reject) => {
      const onMessage = (event: { data?: unknown }) => {
        const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
        let parsed: BridgeRpcResponse;
        try {
          parsed = JSON.parse(text) as BridgeRpcResponse;
        } catch {
          cleanup();
          reject(new Error('Invalid WebSocket bridge response'));
          return;
        }
        if (parsed.id !== payload.id) return;
        cleanup();
        if (parsed.ok) resolve(parsed);
        else reject(new Error(parsed.error));
      };
      const onClose = () => {
        cleanup();
        reject(new Error('WebSocket bridge closed unexpectedly'));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        socket.removeEventListener('message', onMessage);
        socket.removeEventListener('close', onClose);
      };
      const timeout = setTimeout(() => {
        cleanup();
        socket.close();
        reject(new Error('WebSocket bridge request timed out'));
      }, 2000);

      socket.addEventListener('message', onMessage);
      socket.addEventListener('close', onClose);
      try {
        socket.send(JSON.stringify(payload));
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }
}
