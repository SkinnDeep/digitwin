const UINT32_RANGE = 4294967296;

function mixUint32(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

export class SeededRng {
  private readonly seed: number;
  private state: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.state = this.seed;
  }

  nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(this.state ^ (this.state >>> 15), this.state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    const bits = (value ^ (value >>> 14)) >>> 0;
    return (bits + 0.5) / UINT32_RANGE;
  }

  nextInt(minInclusive: number, maxExclusive: number): number {
    if (
      !Number.isSafeInteger(minInclusive) ||
      !Number.isSafeInteger(maxExclusive) ||
      maxExclusive <= minInclusive
    ) {
      throw new RangeError('Expected safe integer bounds with minInclusive < maxExclusive');
    }
    const offset = Math.floor(this.nextFloat() * (maxExclusive - minInclusive));
    return Math.min(minInclusive + offset, maxExclusive - 1);
  }

  fork(streamId: number): SeededRng {
    // Child streams depend on the original seed, regardless of parental draws.
    const streamSeed = mixUint32(streamId + 0x9e3779b9);
    return new SeededRng(mixUint32(this.seed ^ streamSeed));
  }
}
