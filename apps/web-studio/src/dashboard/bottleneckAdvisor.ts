import type { KpiSnapshot, SimModelDocument } from '@digitwin/des-core';
import type { ScenarioOverride } from './scenarios.js';

export type BottleneckSeverity = 'critical' | 'warning';

export interface BottleneckFinding {
  id: string;
  targetType: 'station' | 'resource';
  targetId: string;
  severity: BottleneckSeverity;
  title: string;
  recommendation: string;
  suggestedOverride?: ScenarioOverride;
}

/**
 * Diagnoses utilization, blocking, downtime, changeover, fleet saturation, and buffer saturation.
 */
export function diagnoseBottlenecks(
  doc: SimModelDocument,
  kpi: KpiSnapshot,
): BottleneckFinding[] {
  const findings: BottleneckFinding[] = [];
  const totalTime = Math.max(1e-6, kpi.simTime);
  const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));

  for (const station of Object.values(kpi.stations)) {
    const node = nodeMap.get(station.nodeId);
    const label = node?.name ?? station.nodeId;
    const blockedRatio = kpi.simTime > 0 ? station.stateDurations.blocked / totalTime : 0;
    const downRatio = kpi.simTime > 0 ? station.stateDurations.down / totalTime : 0;
    const setupRatio = kpi.simTime > 0 ? station.stateDurations.setup / totalTime : 0;

    if (station.utilization >= 0.85) {
      findings.push({
        id: `util-${station.nodeId}`,
        targetType: 'station',
        targetId: station.nodeId,
        severity: station.utilization >= 0.92 ? 'critical' : 'warning',
        title: `${label} is saturated (${(station.utilization * 100).toFixed(0)}% util)`,
        recommendation:
          node?.kind === 'processor'
            ? 'Add parallel servers or scale cycle time by 0.8x to relieve bottleneck.'
            : 'Reduce cycle/dwell time or add a parallel branch.',
        ...(node && (node.kind === 'processor' || node.kind === 'combiner' || node.kind === 'separator')
          ? {
              suggestedOverride: {
                kind: 'processTimeScale',
                targetId: node.id,
                value: 0.8,
              },
            }
          : {}),
      });
    }

    if (blockedRatio >= 0.2) {
      findings.push({
        id: `blk-${station.nodeId}`,
        targetType: 'station',
        targetId: station.nodeId,
        severity: 'warning',
        title: `${label} is heavily blocked (${(blockedRatio * 100).toFixed(0)}% of shift)`,
        recommendation: 'Inspect downstream station or transport fleet capacity causing starvation/backpressure.',
      });
    }

    if (downRatio >= 0.1) {
      findings.push({
        id: `down-${station.nodeId}`,
        targetType: 'station',
        targetId: station.nodeId,
        severity: 'warning',
        title: `${label} lost ${(downRatio * 100).toFixed(0)}% to downtime/off-shift`,
        recommendation: 'Review MTBF/MTTR maintenance intervals or add shift buffer capacity.',
      });
    }

    if (setupRatio >= 0.15) {
      findings.push({
        id: `setup-${station.nodeId}`,
        targetType: 'station',
        targetId: station.nodeId,
        severity: 'warning',
        title: `${label} spends ${(setupRatio * 100).toFixed(0)}% in SKU changeovers`,
        recommendation: 'Apply SMED setup reduction or batch similar SKUs upstream.',
      });
    }

    if (node?.kind === 'queue' && node.capacity > 0 && station.wipCount / node.capacity >= 0.85) {
      findings.push({
        id: `qcap-${station.nodeId}`,
        targetType: 'station',
        targetId: station.nodeId,
        severity: 'warning',
        title: `${label} buffer near capacity (${station.wipCount}/${node.capacity})`,
        recommendation: 'Expand buffer capacity or increase downstream service rate.',
        suggestedOverride: {
          kind: 'queueCapacity',
          targetId: node.id,
          value: Math.ceil(node.capacity * 1.5),
        },
      });
    }
  }

  for (const pool of Object.values(kpi.resources ?? {})) {
    if (pool.utilization >= 0.8) {
      const spec = doc.resources.find((r) => r.id === pool.poolId);
      const label = spec?.name ?? pool.poolId;
      findings.push({
        id: `pool-${pool.poolId}`,
        targetType: 'resource',
        targetId: pool.poolId,
        severity: pool.utilization >= 0.92 ? 'critical' : 'warning',
        title: `${label} pool overloaded (${(pool.utilization * 100).toFixed(0)}% util)`,
        recommendation: `Increase pool capacity from ${pool.capacity} to ${pool.capacity + 1} to reduce wait times.`,
        suggestedOverride: {
          kind: 'resourceCapacity',
          targetId: pool.poolId,
          value: pool.capacity + 1,
        },
      });
    }
  }

  findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
  return findings;
}
