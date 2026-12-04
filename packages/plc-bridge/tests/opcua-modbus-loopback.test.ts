import { describe, expect, it } from 'vitest';
import { OPCUAServer, Variant, DataType, StatusCodes } from 'node-opcua';
import net from 'node:net';
import jsmodbus from 'jsmodbus';
import { OpcUaDriver } from '../src/opcUaDriver.js';
import { ModbusTcpDriver } from '../src/modbusTcpDriver.js';
import { PlcWsBridgeServer } from '../src/wsBridgeServer.js';
import { WsBridgeClientDriver } from '../src/wsBridgeClient.js';

describe('OPC-UA & Modbus TCP < 25ms loopback + WS security', () => {
  it('completes OPC-UA photoeye -> actuator roundtrip in < 25ms', async () => {
    const server = new OPCUAServer({ port: 0, resourcePath: '/UA/Test' });
    await server.initialize();
    const ns = server.engine.addressSpace!.getOwnNamespace();
    let pe = false;
    let run = true;
    ns.addVariable({
      organizedBy: server.engine.addressSpace!.rootFolder.objects,
      nodeId: 'ns=1;s=PE',
      browseName: 'PE',
      dataType: 'Boolean',
      value: {
        get: () => new Variant({ dataType: DataType.Boolean, value: pe }),
        set: (v: Variant) => {
          pe = Boolean(v.value);
          run = !pe;
          return StatusCodes.Good;
        },
      },
    });
    ns.addVariable({
      organizedBy: server.engine.addressSpace!.rootFolder.objects,
      nodeId: 'ns=1;s=Run',
      browseName: 'Run',
      dataType: 'Boolean',
      value: { get: () => new Variant({ dataType: DataType.Boolean, value: run }) },
    });
    await server.start();
    const endpoint = server.getEndpointUrl();

    const driver = new OpcUaDriver({ endpointUrl: endpoint });
    await driver.connect();
    // Warm up one exchange so JIT/session caches settle, then measure steady-state scan < 25ms
    await driver.exchange({ 'ns=1;s=PE': false }, [
      { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'ns=1;s=Run' },
    ]);

    const t0 = performance.now();
    const out = await driver.exchange({ 'ns=1;s=PE': true }, [
      { id: 'run', direction: 'output', dataType: 'bool', simTarget: { nodeId: 'c1', property: 'runCmd' }, address: 'ns=1;s=Run' },
    ]);
    expect(performance.now() - t0).toBeLessThan(25);
    expect(out.run).toBe(false);

    await driver.disconnect();
    await server.shutdown();
  }, 20_000);

  it('writes the Modbus TCP photoeye and reads the resulting run command within 25 ms', async () => {
    const tcpServer = net.createServer();
    const coils = Buffer.from([2]);
    const controller = new jsmodbus.server.TCP(tcpServer, { coils });
    controller.on('postWriteSingleCoil', () => {
      coils[0] = (coils[0] & 1) ? 1 : 2;
    });
    await new Promise<void>(resolve => tcpServer.listen(0, '127.0.0.1', resolve));
    const driver = new ModbusTcpDriver({ host: '127.0.0.1', port: (tcpServer.address() as net.AddressInfo).port });
    const bindings = [{
      id: 'run', direction: 'output', dataType: 'bool', address: '2',
      simTarget: { nodeId: 'c1', property: 'runCmd' },
    }] as const;
    try {
      await driver.connect();
      expect((await driver.exchange({ '1': false }, [...bindings])).run).toBe(true);
      const start = performance.now();
      expect((await driver.exchange({ '1': true }, [...bindings])).run).toBe(false);
      expect(performance.now() - start).toBeLessThan(25);
      expect((await driver.exchange({ '1': false }, [...bindings])).run).toBe(true);
    } finally {
      await driver.disconnect();
      await new Promise<void>(resolve => tcpServer.close(() => resolve()));
    }
  });
  it('rejects WS bridge connections missing auth token and binds strictly to 127.0.0.1', async () => {
    const tcpServer = net.createServer();
    new jsmodbus.server.TCP(tcpServer, { holding: Buffer.alloc(16), coils: Buffer.alloc(8) });
    await new Promise<void>((r) => tcpServer.listen(0, '127.0.0.1', r));
    const port = (tcpServer.address() as net.AddressInfo).port;
    const mbDriver = new ModbusTcpDriver({ host: '127.0.0.1', port, unitId: 1 });
    const bridge = new PlcWsBridgeServer({ port: 0, token: 'secret-tok', driver: mbDriver });
    const { url } = await bridge.start();
    expect(url).toContain('ws://127.0.0.1:');

    const badClient = new WsBridgeClientDriver({ url, token: 'wrong' });
    await expect(badClient.connect()).rejects.toThrow();

    const goodClient = new WsBridgeClientDriver({ url, token: 'secret-tok' });
    await goodClient.connect();
    expect(goodClient.isConnected()).toBe(true);
    const out = await goodClient.exchange({}, [
      { id: 'reg0', direction: 'output', dataType: 'int16', simTarget: { nodeId: 'c1', property: 'spd' }, address: '40001' },
    ]);
    expect(out.reg0).toBe(0);
    await bridge.stop();
    await expect.poll(() => goodClient.isConnected()).toBe(false);
    await expect(goodClient.exchange({}, [])).rejects.toThrow('not connected');
    await goodClient.disconnect();
    tcpServer.close();
  });
});
