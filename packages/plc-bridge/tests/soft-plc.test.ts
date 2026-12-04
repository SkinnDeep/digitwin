import { describe, expect, it } from 'vitest';
import { SoftPlcDriver } from '../src/softPlc.js';

describe('SoftPlcDriver', () => {
  it('evaluates boolean logic and TON/TOF timers deterministically without eval', async () => {
    let nowMs = 0;
    const plc = new SoftPlcDriver(
      `
      // Conveyor interlock + jam timer + off-delay pulse
      runCmd := NOT photoeyeExit AND startBtn;
      jammed := TON(photoeyeExit, 500);
      holdOut := TOF(photoeyeExit, 200);
      `,
      () => nowMs,
    );
    await plc.connect();
    let out = await plc.exchange({ photoeyeExit: false, startBtn: true }, []);
    expect(out.runCmd).toBe(true);
    expect(out.jammed).toBe(false);
    expect(out.holdOut).toBe(false);

    nowMs = 100;
    out = await plc.exchange({ photoeyeExit: true, startBtn: true }, []);
    expect(out.runCmd).toBe(false);
    expect(out.jammed).toBe(false);
    expect(out.holdOut).toBe(true);

    nowMs = 650;
    out = await plc.exchange({ photoeyeExit: true, startBtn: true }, []);
    expect(out.jammed).toBe(true);

    nowMs = 700;
    out = await plc.exchange({ photoeyeExit: false, startBtn: true }, []);
    expect(out.jammed).toBe(false);
    expect(out.holdOut).toBe(true);

    nowMs = 950;
    out = await plc.exchange({ photoeyeExit: false, startBtn: true }, []);
    expect(out.holdOut).toBe(false);
  });

  it('rejects malformed or unsafe expressions at parse time', () => {
    expect(() => new SoftPlcDriver('x := window.alert(1);')).toThrow();
    expect(() => new SoftPlcDriver('x := 1 + ;')).toThrow();
  });
});
