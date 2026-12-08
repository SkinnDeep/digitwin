import { validateModel, type SimEdge, type SimModelDocument, type SimNode } from '@digitwin/des-core';
import type { ExtractedLayout, ExtractedStation } from './layoutExtractor.js';

export interface NormPoint {
  x: number;
  y: number;
}

export interface MetricScale {
  metersPerNormX: number;
  metersPerNormY: number;
}

export function computeMetricScale(
  p1: NormPoint,
  p2: NormPoint,
  realMeters: number,
  imageWidth: number,
  imageHeight: number,
): MetricScale {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
    throw new RangeError('Image dimensions must be positive finite numbers.');
  }
  if (!Number.isFinite(realMeters) || realMeters <= 0) {
    throw new RangeError('Calibration real-world length must be a positive finite number.');
  }

  const dxPx = (p2.x - p1.x) * imageWidth;
  const dyPx = (p2.y - p1.y) * imageHeight;
  const pxDist = Math.hypot(dxPx, dyPx);
  if (!Number.isFinite(pxDist) || pxDist <= 1e-6) {
    throw new RangeError('Calibration points must have non-zero pixel distance.');
  }

  const metersPerPixel = realMeters / pxDist;
  return {
    metersPerNormX: metersPerPixel * imageWidth,
    metersPerNormY: metersPerPixel * imageHeight,
  };
}

function stationToSimNode(station: ExtractedStation, scale: MetricScale): SimNode {
  const x = (station.xNorm - 0.5) * scale.metersPerNormX;
  const z = (station.yNorm - 0.5) * scale.metersPerNormY;
  const ry = ((station.rotationDeg ?? 0) * Math.PI) / 180;
  const pose = {
    position: [x, 0, z] as [number, number, number],
    rotation: [0, ry, 0] as [number, number, number],
  };
  const base = {
    id: station.id,
    name: station.name,
    pose,
    flowPosition: { x: x * 120, y: z * 120 },
  };

  switch (station.kind) {
    case 'source':
      return {
        ...base,
        kind: 'source',
        interarrival: { type: 'exponential', rate: 0.125 },
        entityType: 'Part',
      };
    case 'queue':
      return {
        ...base,
        kind: 'queue',
        capacity: 12,
        discipline: 'FIFO',
      };
    case 'conveyor':
      return {
        ...base,
        kind: 'conveyor',
        length: 3,
        speed: 0.6,
        slotSpacing: 0.5,
        accumulating: true,
      };
    case 'rotaryTable':
      return {
        ...base,
        kind: 'rotaryTable',
        stations: 6,
        indexTime: 1.5,
        dwellTime: { type: 'normal', mean: 4, stdDev: 0.3, min: 2 },
      };
    case 'rack':
      return {
        ...base,
        kind: 'rack',
        bays: 3,
        levels: 3,
        slotsPerBay: 2,
        dwellTime: { type: 'constant', value: 30 },
      };
    case 'sink':
      return {
        ...base,
        kind: 'sink',
      };
    case 'processor':
    default:
      return {
        ...base,
        kind: 'processor',
        processTime: { type: 'normal', mean: 6, stdDev: 0.5, min: 2 },
      };
  }
}

export function layoutToSimNodes(
  layout: ExtractedLayout,
  scale: MetricScale,
): { nodes: SimNode[]; edges: SimEdge[] } {
  const nodes = layout.stations.map((station) => stationToSimNode(station, scale));
  const usedIds = new Set(nodes.map((n) => n.id));
  const edges: SimEdge[] = [];
  let edgeSeq = 1;
  for (const conn of layout.connections) {
    while (usedIds.has(`flow-edge-${edgeSeq}`)) edgeSeq++;
    const id = `flow-edge-${edgeSeq++}`;
    usedIds.add(id);
    edges.push({
      id,
      kind: 'material',
      from: conn.from,
      to: conn.to,
    });
  }
  return { nodes, edges };
}

export function buildCalibratedDocument(
  layout: ExtractedLayout,
  scale: MetricScale,
  name = 'Calibrated Floorplan',
): SimModelDocument {
  const { nodes, edges } = layoutToSimNodes(layout, scale);
  let activeEdges = [...edges];
  const makeDoc = (): SimModelDocument => ({
    schemaVersion: '1.0.0',
    metadata: { name: name.trim() || 'Calibrated Floorplan', units: 'meters', seed: 1 },
    nodes,
    edges: activeEdges,
    resources: [],
    plcTags: [],
    experiments: [],
  });

  let doc = makeDoc();
  let check = validateModel(doc);
  while (!check.ok && activeEdges.length > 0) {
    activeEdges = activeEdges.slice(0, -1);
    doc = makeDoc();
    check = validateModel(doc);
  }
  if (!check.ok) {
    throw new Error(check.errors.join('\n'));
  }
  return check.value;
}
