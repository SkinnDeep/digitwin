import type { DistributionSpec } from './distributions.js';
import type { ReliabilitySpec, ShiftWindow } from './schema.js';

export class ReliabilityController {
  failed = false;
  onShift = true;

  constructor(
    reliability: ReliabilitySpec | undefined,
    shifts: readonly ShiftWindow[] | undefined,
    sample: (distribution: DistributionSpec) => number,
    schedule: (type: string, delay: number, action: () => void) => void,
    changed: () => void,
  ) {
    if (shifts?.length) {
      const activeAt = (time: number) => shifts.some(w => w.startSec <= time && time < w.endSec);
      this.onShift = activeAt(0);
      const boundaries = new Set(shifts.flatMap(w => [w.startSec, w.endSec]));
      for (const time of boundaries) {
        if (time > 0) schedule('shift-change', time, () => {
          this.onShift = activeAt(time);
          changed();
        });
      }
    }
    if (reliability) {
      const fail = () => {
        this.failed = true;
        changed();
        schedule('repair', sample(reliability.mttr), repair);
      };
      const repair = () => {
        this.failed = false;
        changed();
        schedule('failure', sample(reliability.mtbf), fail);
      };
      schedule('failure', sample(reliability.mtbf), fail);
    }
  }

  get available(): boolean {
    return this.onShift && !this.failed;
  }
}
