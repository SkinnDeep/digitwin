import http from 'node:http';
import type net from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import type { PlcTagBinding } from '@digitwin/des-core';
import type { PlcDriver, PlcValue } from './tagTable.js';

export interface PlcWsBridgeServerOptions {
  port: number;
  token: string;
  driver: PlcDriver;
}

export type BridgeRpcRequest =
  | { id: number; type: 'CONNECT' }
  | { id: number; type: 'DISCONNECT' }
  | { id: number; type: 'EXCHANGE'; inputs: Record<string, PlcValue>; outputBindings: PlcTagBinding[] };

export type BridgeRpcResponse =
  | { id: number; ok: true; outputs?: Record<string, PlcValue> }
  | { id: number; ok: false; error: string };

export class PlcWsBridgeServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;

  constructor(private readonly options: PlcWsBridgeServerOptions) {}

  async start(): Promise<{ url: string; port: number }> {
    if (this.httpServer) {
      const addr = this.httpServer.address() as net.AddressInfo;
      return { url: `ws://127.0.0.1:${addr.port}`, port: addr.port };
    }

    const httpServer = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (req, socket, head) => {
      const headerToken = req.headers['x-bridge-token'];
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const queryToken = parsedUrl.searchParams.get('token');
      const presented = typeof headerToken === 'string' ? headerToken : queryToken;

      if (!presented || presented !== this.options.token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    });

    wss.on('connection', (ws: WebSocket) => {
      ws.on('message', async (raw) => {
        let reqId = 0;
        try {
          const msg = JSON.parse(raw.toString()) as BridgeRpcRequest;
          reqId = msg.id;
          if (msg.type === 'CONNECT') {
            await this.options.driver.connect();
            ws.send(JSON.stringify({ id: reqId, ok: true } satisfies BridgeRpcResponse));
          } else if (msg.type === 'DISCONNECT') {
            await this.options.driver.disconnect();
            ws.send(JSON.stringify({ id: reqId, ok: true } satisfies BridgeRpcResponse));
          } else if (msg.type === 'EXCHANGE') {
            const outputs = await this.options.driver.exchange(msg.inputs, msg.outputBindings);
            ws.send(JSON.stringify({ id: reqId, ok: true, outputs } satisfies BridgeRpcResponse));
          } else {
            ws.send(JSON.stringify({ id: reqId, ok: false, error: 'Unsupported RPC command' } satisfies BridgeRpcResponse));
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          ws.send(JSON.stringify({ id: reqId, ok: false, error: message } satisfies BridgeRpcResponse));
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(this.options.port, '127.0.0.1', () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });

    this.httpServer = httpServer;
    this.wss = wss;
    const addr = httpServer.address() as net.AddressInfo;
    return { url: `ws://127.0.0.1:${addr.port}`, port: addr.port };
  }

  async stop(): Promise<void> {
    const wss = this.wss;
    const httpServer = this.httpServer;
    this.wss = null;
    this.httpServer = null;

    if (wss) {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    if (this.options.driver.isConnected()) {
      await this.options.driver.disconnect();
    }
  }
}
