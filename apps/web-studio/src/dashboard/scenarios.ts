import {
  validateModel,
  type DistributionSpec,
  type SimModelDocument,
} from '@digitwin/des-core';

export interface ScenarioOverride {
  kind: 'resourceCapacity' | 'processTimeScale' | 'conveyorSpeed' | 'queueCapacity';
  targetId: string;
  value: number;
}

export interface ExperimentScenario {
  id: string;
  name: string;
  overrides: ScenarioOverride[];
}

function scaleDistribution(spec: DistributionSpec, factor: number): DistributionSpec {
  const f = Math.max(0.05, factor);
  switch (spec.type) {
    case 'constant':
      return { type: 'constant', value: spec.value * f };
    case 'uniform':
      return { type: 'uniform', min: spec.min * f, max: spec.max * f };
    case 'triangular':
      return { type: 'triangular', min: spec.min * f, mode: spec.mode * f, max: spec.max * f };
    case 'normal':
      return {
        type: 'normal',
        mean: spec.mean * f,
        stdDev: Math.max(1e-4, spec.stdDev * f),
        ...(spec.min !== undefined ? { min: spec.min * f } : {}),
      };
    case 'exponential':
      return { type: 'exponential', rate: spec.rate / f };
    case 'lognormal':
      return { type: 'lognormal', mu: spec.mu + Math.log(f), sigma: spec.sigma };
    case 'weibull':
      return { type: 'weibull', shape: spec.shape, scale: Math.max(1e-4, spec.scale * f) };
    case 'empirical':
      return { type: 'empirical', samples: spec.samples.map((s) => s * f) };
  }
}

export function applyScenarioToDocument(
  doc: SimModelDocument,
  scenario: ExperimentScenario,
): SimModelDocument {
  const next = structuredClone(doc);
  for (const ov of scenario.overrides) {
    if (!Number.isFinite(ov.value) || ov.value <= 0) continue;
    if (ov.kind === 'resourceCapacity') {
      const pool = next.resources.find((r) => r.id === ov.targetId);
      if (pool) pool.capacity = Math.max(1, Math.trunc(ov.value));
    } else if (ov.kind === 'processTimeScale') {
      const node = next.nodes.find((n) => n.id === ov.targetId);
      if (node && (node.kind === 'processor' || node.kind === 'combiner' || node.kind === 'separator')) {
        node.processTime = scaleDistribution(node.processTime, ov.value);
      }
    } else if (ov.kind === 'conveyorSpeed') {
      const node = next.nodes.find((n) => n.id === ov.targetId);
      if (node && node.kind === 'conveyor') {
        node.speed = Math.max(0.05, ov.value);
      }
    } else if (ov.kind === 'queueCapacity') {
      const node = next.nodes.find((n) => n.id === ov.targetId);
      if (node && node.kind === 'queue') {
        node.capacity = Math.max(1, Math.trunc(ov.value));
      }
    }
  }
  const validated = validateModel(next);
  if (!validated.ok) {
    throw new Error(`Invalid scenario "${scenario.name}": ${validated.errors.join('; ')}`);
  }
  return validated.value;
}
