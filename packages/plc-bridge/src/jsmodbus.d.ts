declare module 'jsmodbus' {
  import type net from 'node:net';

  export interface ModbusResponseBody {
    valuesAsArray: number[];
    values: Buffer;
  }

  export interface ModbusTcpClient {
    readCoils(start: number, count: number): Promise<{ response: { body: ModbusResponseBody } }>;
    readHoldingRegisters(start: number, count: number): Promise<{ response: { body: ModbusResponseBody } }>;
    writeSingleCoil(address: number, value: boolean): Promise<unknown>;
    writeSingleRegister(address: number, value: number): Promise<unknown>;
    writeMultipleRegisters(address: number, values: number[] | Buffer): Promise<unknown>;
  }

  export class ModbusTCPClient implements ModbusTcpClient {
    constructor(socket: net.Socket, unitId?: number, timeout?: number);
    readCoils(start: number, count: number): Promise<{ response: { body: ModbusResponseBody } }>;
    readHoldingRegisters(start: number, count: number): Promise<{ response: { body: ModbusResponseBody } }>;
    writeSingleCoil(address: number, value: boolean): Promise<unknown>;
    writeSingleRegister(address: number, value: number): Promise<unknown>;
    writeMultipleRegisters(address: number, values: number[] | Buffer): Promise<unknown>;
  }

  export class ModbusTCPServer {
    constructor(
      server: net.Server,
      options?: {
        holding?: Buffer;
        coils?: Buffer;
        discrete?: Buffer;
        input?: Buffer;
      },
    );
    on(event: 'postWriteSingleCoil', listener: () => void): this;
  }

  const jsmodbus: {
    client: { TCP: typeof ModbusTCPClient };
    server: { TCP: typeof ModbusTCPServer };
  };
  export default jsmodbus;
}
