import { readFile } from 'node:fs/promises';
import { validateModel } from '@digitwin/des-core';
import type { PlcDriver } from './tagTable.js';
import { PlcWsBridgeServer } from './wsBridgeServer.js';

async function main(): Promise<void> {
  const [protocol, endpoint, modelPath] = process.argv.slice(2);
  const token = process.env.DIGITWIN_BRIDGE_TOKEN;
  const port = Number(process.env.DIGITWIN_BRIDGE_PORT ?? 4840);
  if (!token?.trim() || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Set DIGITWIN_BRIDGE_TOKEN and use a valid DIGITWIN_BRIDGE_PORT.');
  }
  if (!endpoint || !['opcua', 'modbus-tcp', 'ethernet-ip'].includes(protocol)) {
    throw new Error('Usage: bridge <opcua|modbus-tcp|ethernet-ip> <endpoint> [model.digitwin.json]');
  }
  let modelJson: string | undefined;
  if (modelPath === '--stdin-model') {
    process.stdin.setEncoding('utf8');
    modelJson = '';
    for await (const chunk of process.stdin) modelJson += chunk;
  } else if (modelPath) {
    modelJson = await readFile(modelPath, 'utf8');
  }
  const model = modelJson === undefined ? undefined : validateModel(JSON.parse(modelJson));
  if (model && !model.ok) throw new Error(model.errors.join('\n'));
  const inputBindings = (model?.value.plcTags ?? []).filter(binding => binding.direction === 'input');
  const inputAddresses = Object.fromEntries(inputBindings.map(binding => [binding.id, binding.address]));
  let driver: PlcDriver;
  if (protocol === 'opcua') {
    const { OpcUaDriver } = await import('./opcUaDriver.js');
    driver = new OpcUaDriver({ endpointUrl: endpoint, inputBindings });
  } else if (protocol === 'modbus-tcp') {
    const { ModbusTcpDriver } = await import('./modbusTcpDriver.js');
    const address = new URL(`tcp://${endpoint}`);
    driver = new ModbusTcpDriver({ host: address.hostname.replace(/^\[|\]$/g, ''), port: Number(address.port || 502), inputBindings });
  } else {
    const { EthernetIpDriver } = await import('./ethernetIpDriver.js');
    driver = new EthernetIpDriver({ host: endpoint, inputAddresses });
  }
  const bridge = new PlcWsBridgeServer({ port, token, driver });
  const { url } = await bridge.start();
  console.log(url);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void bridge.stop().catch(() => { process.exitCode = 1; }));
  }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
