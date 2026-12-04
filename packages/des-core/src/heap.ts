export interface SimEvent<TPayload = unknown> {
  timestamp: number;
  priority: number;
  sequenceId: number;
  type: string;
  nodeId: string;
  payload: TPayload;
}

class MinHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (left: T, right: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  clear(): void {
    this.items.length = 0;
  }

  push(item: T): void {
    const items = this.items;
    let index = items.length;
    items.push(item);

    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(items[parent], item) <= 0) break;
      items[index] = items[parent];
      index = parent;
    }

    items[index] = item;
  }

  pop(): T | undefined {
    const items = this.items;
    if (items.length <= 1) return items.pop();

    const first = items[0];
    const last = items[items.length - 1];
    items.pop();

    let index = 0;
    while (2 * index + 1 < items.length) {
      let child = 2 * index + 1;
      const right = child + 1;
      if (right < items.length && this.compare(items[right], items[child]) < 0) {
        child = right;
      }
      if (this.compare(last, items[child]) <= 0) break;
      items[index] = items[child];
      index = child;
    }

    items[index] = last;
    return first;
  }
}

export class EventQueue {
  private sequenceId = 0;
  private readonly heap = new MinHeap<SimEvent>((left, right) =>
    (left.timestamp - right.timestamp) ||
    (left.priority - right.priority) ||
    (left.sequenceId - right.sequenceId),
  );

  push(event: Omit<SimEvent, 'sequenceId'>): SimEvent {
    const queuedEvent: SimEvent = { ...event, sequenceId: this.sequenceId++ };
    this.heap.push(queuedEvent);
    return queuedEvent;
  }

  pop(): SimEvent | undefined {
    return this.heap.pop();
  }

  peek(): SimEvent | undefined {
    return this.heap.peek();
  }

  get size(): number {
    return this.heap.size;
  }

  clear(): void {
    this.heap.clear();
  }
}

export class SimClock {
  private time = 0;

  get now(): number {
    return this.time;
  }

  advanceTo(time: number): void {
    if (Number.isNaN(time) || time < this.time) {
      throw new RangeError('Simulation time must be nonnegative and monotonic');
    }
    this.time = time;
  }

  reset(): void {
    this.time = 0;
  }
}
