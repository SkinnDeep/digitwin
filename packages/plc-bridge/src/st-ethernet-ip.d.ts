declare module 'st-ethernet-ip' {
  export class Tag {
    constructor(tagname: string, program?: string | null, datatype?: number | null);
    value: unknown;
  }

  export class Controller {
    connect(ipAddr: string, slot?: number): Promise<void>;
    destroy(): void;
    readTag(tag: Tag): Promise<void>;
    writeTag(tag: Tag): Promise<void>;
  }
}
