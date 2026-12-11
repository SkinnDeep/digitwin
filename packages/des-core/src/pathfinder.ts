import type { SimModelDocument } from './schema.js';

export interface ObstacleBox {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
}

export function buildModelObstacles(
  doc: SimModelDocument,
  excludeNodeIds?: ReadonlySet<string>,
): ObstacleBox[] {
  const obstacles: ObstacleBox[] = [];
  for (const barrier of doc.navigation?.barriers ?? []) {
    obstacles.push({
      x: barrier.x,
      z: barrier.z,
      halfW: barrier.width / 2 + 0.3,
      halfD: barrier.depth / 2 + 0.3,
    });
  }
  for (const node of doc.nodes) {
    if (excludeNodeIds?.has(node.id)) continue;
    const [x, , z] = node.pose.position;
    if (node.kind === 'rack') {
      obstacles.push({
        x,
        z,
        halfW: Math.max(0.75, (node.bays * 1.15) / 2 + 0.3),
        halfD: 0.72,
      });
    } else if (node.kind === 'processor' || node.kind === 'combiner' || node.kind === 'separator') {
      obstacles.push({ x, z, halfW: 0.9, halfD: 0.8 });
    } else if (node.kind === 'rotaryTable') {
      obstacles.push({ x, z, halfW: 1.15, halfD: 1.15 });
    }
  }
  return obstacles;
}

function pointBlocked(
  x: number,
  z: number,
  obstacles: ReadonlyArray<ObstacleBox>,
  start: readonly [number, number],
  goal: readonly [number, number],
  clearanceSq: number,
): boolean {
  const dxStart = x - start[0];
  const dzStart = z - start[1];
  if (dxStart * dxStart + dzStart * dzStart <= clearanceSq) return false;
  const dxGoal = x - goal[0];
  const dzGoal = z - goal[1];
  if (dxGoal * dxGoal + dzGoal * dzGoal <= clearanceSq) return false;

  for (const obs of obstacles) {
    if (Math.abs(x - obs.x) <= obs.halfW && Math.abs(z - obs.z) <= obs.halfD) {
      return true;
    }
  }
  return false;
}

function simplifyPolyline(points: Array<[number, number]>): Array<[number, number]> {
  if (points.length <= 2) return points;
  const out: Array<[number, number]> = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const dx1 = curr[0] - prev[0];
    const dz1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0];
    const dz2 = next[1] - curr[1];
    if (Math.abs(dx1 * dz2 - dz1 * dx2) > 1e-6 || dx1 * dx2 + dz1 * dz2 < 0) {
      out.push(curr);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

/**
 * Computes an 8-directional obstacle-avoiding A* path on the factory floor XZ plane.
 */
export function computeAStarPath(
  start: readonly [number, number],
  goal: readonly [number, number],
  obstacles: ReadonlyArray<ObstacleBox>,
  resolution = 0.5,
): Array<[number, number]> {
  const sx = start[0];
  const sz = start[1];
  const gx = goal[0];
  const gz = goal[1];
  if (
    obstacles.length === 0 ||
    Math.hypot(gx - sx, gz - sz) <= resolution * 0.5 ||
    !Number.isFinite(resolution) ||
    resolution <= 0
  ) {
    return [[sx, sz], [gx, gz]];
  }

  let minX = Math.min(sx, gx);
  let maxX = Math.max(sx, gx);
  let minZ = Math.min(sz, gz);
  let maxZ = Math.max(sz, gz);
  for (const obs of obstacles) {
    minX = Math.min(minX, obs.x - obs.halfW);
    maxX = Math.max(maxX, obs.x + obs.halfW);
    minZ = Math.min(minZ, obs.z - obs.halfD);
    maxZ = Math.max(maxZ, obs.z + obs.halfD);
  }
  const margin = Math.max(3, resolution * 6);
  minX -= margin;
  maxX += margin;
  minZ -= margin;
  maxZ += margin;

  const toIx = (x: number) => Math.round((x - minX) / resolution);
  const toIz = (z: number) => Math.round((z - minZ) / resolution);
  const toWx = (ix: number) => minX + ix * resolution;
  const toWz = (iz: number) => minZ + iz * resolution;

  const maxIx = Math.max(1, toIx(maxX));
  const maxIz = Math.max(1, toIz(maxZ));
  const startIx = Math.max(0, Math.min(maxIx, toIx(sx)));
  const startIz = Math.max(0, Math.min(maxIz, toIz(sz)));
  const goalIx = Math.max(0, Math.min(maxIx, toIx(gx)));
  const goalIz = Math.max(0, Math.min(maxIz, toIz(gz)));

  if (startIx === goalIx && startIz === goalIz) {
    return [[sx, sz], [gx, gz]];
  }

  const clearanceSq = (resolution * 1.15) * (resolution * 1.15);
  const cols = maxIx + 1;
  const key = (ix: number, iz: number) => iz * cols + ix;
  const startKey = key(startIx, startIz);
  const goalKey = key(goalIx, goalIz);

  const gScore = new Map<number, number>([[startKey, 0]]);
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const open: Array<{ k: number; ix: number; iz: number; f: number }> = [
    {
      k: startKey,
      ix: startIx,
      iz: startIz,
      f: Math.hypot(goalIx - startIx, goalIz - startIz),
    },
  ];

  const dirs: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  const octile = (ix: number, iz: number) => {
    const dx = Math.abs(goalIx - ix);
    const dz = Math.abs(goalIz - iz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };

  let expansions = 0;
  const MAX_EXPANSIONS = 4000;
  let found = false;

  while (open.length > 0 && expansions < MAX_EXPANSIONS) {
    // Min-scan is very fast for typical <4k grid graphs and avoids extra structures.
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i]!.f < open[bestIdx]!.f) bestIdx = i;
    }
    const current = open[bestIdx]!;
    open[bestIdx] = open[open.length - 1]!;
    open.pop();

    if (current.k === goalKey) {
      found = true;
      break;
    }
    if (closed.has(current.k)) continue;
    closed.add(current.k);
    expansions++;

    const currentG = gScore.get(current.k)!;
    for (const [dx, dz, cost] of dirs) {
      const nx = current.ix + dx;
      const nz = current.iz + dz;
      if (nx < 0 || nx > maxIx || nz < 0 || nz > maxIz) continue;
      const nk = key(nx, nz);
      if (closed.has(nk)) continue;

      if (
        pointBlocked(toWx(nx), toWz(nz), obstacles, start, goal, clearanceSq)
      ) {
        continue;
      }
      // Disallow diagonal corner-cutting across blocked orthogonal neighbors.
      if (dx !== 0 && dz !== 0) {
        if (
          pointBlocked(toWx(current.ix + dx), toWz(current.iz), obstacles, start, goal, clearanceSq) ||
          pointBlocked(toWx(current.ix), toWz(current.iz + dz), obstacles, start, goal, clearanceSq)
        ) {
          continue;
        }
      }

      const tentativeG = currentG + cost;
      const prevG = gScore.get(nk);
      if (prevG === undefined || tentativeG < prevG) {
        cameFrom.set(nk, current.k);
        gScore.set(nk, tentativeG);
        open.push({ k: nk, ix: nx, iz: nz, f: tentativeG + octile(nx, nz) });
      }
    }
  }

  if (!found) {
    return [[sx, sz], [gx, gz]];
  }

  const raw: Array<[number, number]> = [];
  let traceKey: number | undefined = goalKey;
  while (traceKey !== undefined && traceKey !== startKey) {
    const iz = Math.floor(traceKey / cols);
    const ix = traceKey - iz * cols;
    raw.push([toWx(ix), toWz(iz)]);
    traceKey = cameFrom.get(traceKey);
  }
  raw.reverse();

  const pts: Array<[number, number]> = [[sx, sz]];
  for (let i = 1; i < raw.length - 1; i++) {
    pts.push(raw[i]!);
  }
  pts.push([gx, gz]);
  return simplifyPolyline(pts);
}

export function polylineLength(points: ReadonlyArray<readonly [number, number]>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    total += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
  }
  return total;
}

export function samplePolyline(
  points: ReadonlyArray<readonly [number, number]>,
  distance: number,
): { x: number; z: number; yaw: number } {
  if (points.length === 0) return { x: 0, z: 0, yaw: 0 };
  if (points.length === 1) return { x: points[0]![0], z: points[0]![1], yaw: 0 };

  let remaining = Math.max(0, distance);
  let lastYaw = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const segLen = Math.hypot(dx, dz);
    if (segLen > 1e-6) {
      lastYaw = Math.atan2(-dz, dx);
    }
    if (segLen > 1e-6 && remaining <= segLen) {
      const t = remaining / segLen;
      return {
        x: a[0] + dx * t,
        z: a[1] + dz * t,
        yaw: lastYaw,
      };
    }
    remaining = Math.max(0, remaining - segLen);
  }

  const end = points[points.length - 1]!;
  return { x: end[0], z: end[1], yaw: lastYaw };
}
