import { describe, expect, it } from 'vitest';
import { EventQueue, SimClock } from '../src/heap.js';
import { SeededRng } from '../src/rng.js';

describe('EventQueue & SimClock', () => {
  it('orders events by timestamp, then priority, then sequenceId', () => {
    const q = new EventQueue();
    q.push({ timestamp: 10, priority: 2, type: 'A', nodeId: 'n1', payload: null });
    q.push({ timestamp: 5, priority: 5, type: 'B', nodeId: 'n1', payload: null });
    q.push({ timestamp: 10, priority: 1, type: 'C', nodeId: 'n1', payload: null });
    q.push({ timestamp: 10, priority: 1, type: 'D', nodeId: 'n1', payload: null });
    expect([q.pop()?.type, q.pop()?.type, q.pop()?.type, q.pop()?.type]).toEqual(['B', 'C', 'D', 'A']);
  });

  it('rejects backward SimClock jumps', () => {
    const clock = new SimClock();
    clock.advanceTo(12.5);
    expect(() => clock.advanceTo(12.0)).toThrow(/monotonic/i);
  });
});

describe('SeededRng', () => {
  it('replays bit-identical sequences from the same seed and forks deterministically', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const drawsA = Array.from({ length: 100 }, () => a.nextFloat());
    const drawsB = Array.from({ length: 100 }, () => b.nextFloat());
    expect(drawsA).toEqual(drawsB);
    expect(a.fork(3).nextFloat()).toBe(b.fork(3).nextFloat());
  });

  it('guarantees open-interval (0, 1) floats over 100,000 draws across edge seeds', () => {
    for (const seed of [0, 1, 0xffffffff, -1, 123456789]) {
      const rng = new SeededRng(seed);
      for (let i = 0; i < 20_000; i++) {
        const u = rng.nextFloat();
        expect(u).toBeGreaterThan(0);
        expect(u).toBeLessThan(1);
      }
    }
  });
});
