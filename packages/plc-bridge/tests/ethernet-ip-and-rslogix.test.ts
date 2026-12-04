import { describe, expect, it } from 'vitest';
import { EthernetIpDriver } from '../src/ethernetIpDriver.js';
import { importRsLogixCsv, importRsLogixL5x, parseRsLogixAddress } from '../src/rslogixParser.js';

describe('RSLogix parser & EtherNet/IP CIP driver', () => {
  it('parses controller, program-scoped, UDT, and array tag addresses', () => {
    expect(parseRsLogixAddress('Photoeye_01')).toEqual({
      scope: 'controller',
      rootTag: 'Photoeye_01',
      elementPath: 'Photoeye_01',
      arrayIndices: [],
    });
    expect(parseRsLogixAddress('Program:MainProgram.Cell1.Station[2].Busy')).toEqual({
      scope: 'program',
      programName: 'MainProgram',
      rootTag: 'Cell1',
      elementPath: 'Program:MainProgram.Cell1.Station[2].Busy',
      arrayIndices: [2],
    });
  });

  it('imports RSLogix CSV & L5X tag tables and runs < 25ms CIP loopback', async () => {
    const csv =
      'TYPE,SCOPE,NAME,DESCRIPTION,DATATYPE,SPECIFIER,ATTRIBUTES\n' +
      'TAG,,PE_Exit,"Exit PE",BOOL,,\n' +
      'TAG,MainProgram,Conv_Run,"Run",BOOL,,\n';
    const tags = importRsLogixCsv(csv);
    expect(tags).toHaveLength(2);
    expect(tags[1].address).toBe('Program:MainProgram.Conv_Run');

    const l5x =
      '<RSLogix5000Content><Controller><Tags><Tag Name="CycleTime" DataType="REAL"/></Tags></Controller></RSLogix5000Content>';
    expect(importRsLogixL5x(l5x)[0].dataType).toBe('float32');

    const mem: Record<string, boolean | number> = {
      PE_Exit: false,
      'Program:MainProgram.Conv_Run': true,
    };
    const driver = new EthernetIpDriver({
      host: '192.168.1.10',
      slot: 0,
      clientFactory: () => ({
        async connect() {},
        async disconnect() {},
        async readTag(addr) {
          return mem[addr] ?? false;
        },
        async writeTag(addr, val) {
          mem[addr] = val;
          if (addr === 'PE_Exit') mem['Program:MainProgram.Conv_Run'] = !val;
        },
      }),
    });
    await driver.connect();
    const t0 = performance.now();
    const out = await driver.exchange({ PE_Exit: true }, [
      {
        id: 'run',
        direction: 'output',
        dataType: 'bool',
        simTarget: { nodeId: 'c1', property: 'runCmd' },
        address: 'Program:MainProgram.Conv_Run',
      },
    ]);
    expect(performance.now() - t0).toBeLessThan(25);
    expect(out.run).toBe(false);
    await driver.disconnect();
  });
});
