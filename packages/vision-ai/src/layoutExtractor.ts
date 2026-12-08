import type { GeminiVisionClient } from './geminiClient.js';

export type ExtractedStationKind =
  | 'source'
  | 'queue'
  | 'processor'
  | 'conveyor'
  | 'rotaryTable'
  | 'rack'
  | 'sink';

const VALID_KINDS = new Set<ExtractedStationKind>([
  'source',
  'queue',
  'processor',
  'conveyor',
  'rotaryTable',
  'rack',
  'sink',
]);

export interface ExtractedStation {
  id: string;
  name: string;
  kind: ExtractedStationKind;
  xNorm: number;
  yNorm: number;
  rotationDeg?: number;
}

export interface ExtractedLayout {
  stations: ExtractedStation[];
  connections: Array<{ from: string; to: string }>;
  warnings: string[];
}

export class LayoutParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LayoutParseError';
  }
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function clamp01(value: unknown, fallback = 0.5): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, num));
}

export function parseAndSanitizeLayoutJson(rawText: string): ExtractedLayout {
  const cleaned = stripCodeFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new LayoutParseError(`Invalid layout JSON: ${detail}`);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new LayoutParseError('Invalid layout JSON: root must be an object');
  }

  const obj = parsed as { stations?: unknown; connections?: unknown };
  if (!Array.isArray(obj.stations)) {
    throw new LayoutParseError('Invalid layout JSON: stations must be an array');
  }

  const warnings: string[] = [];
  const usedIds = new Set<string>();
  const stations: ExtractedStation[] = [];

  for (let i = 0; i < obj.stations.length; i++) {
    const rawStation = obj.stations[i];
    if (!rawStation || typeof rawStation !== 'object') {
      warnings.push(`Skipped invalid station entry at index ${i}.`);
      continue;
    }
    const rec = rawStation as Record<string, unknown>;
    const baseId =
      typeof rec.id === 'string' && rec.id.trim().length > 0 ? rec.id.trim() : `station-${i + 1}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}_${suffix++}`;
    }
    if (id !== baseId) {
      warnings.push(`Deduplicated station id '${baseId}' -> '${id}'.`);
    }
    usedIds.add(id);

    const rawKind = typeof rec.kind === 'string' ? rec.kind.trim() : '';
    let kind: ExtractedStationKind = 'processor';
    if (VALID_KINDS.has(rawKind as ExtractedStationKind)) {
      kind = rawKind as ExtractedStationKind;
    } else {
      warnings.push(`Station '${id}' had unknown kind '${rawKind}'; defaulted to 'processor'.`);
    }

    const xNorm = clamp01(rec.xNorm);
    const yNorm = clamp01(rec.yNorm);
    if (xNorm !== rec.xNorm || yNorm !== rec.yNorm) {
      warnings.push(`Clamped normalized coordinates for station '${id}' into [0, 1].`);
    }

    const name = typeof rec.name === 'string' && rec.name.trim().length > 0 ? rec.name.trim() : id;
    const rotationDeg =
      typeof rec.rotationDeg === 'number' && Number.isFinite(rec.rotationDeg)
        ? rec.rotationDeg
        : undefined;

    stations.push({ id, name, kind, xNorm, yNorm, ...(rotationDeg !== undefined ? { rotationDeg } : {}) });
  }

  const connections: Array<{ from: string; to: string }> = [];
  const seenEdges = new Set<string>();
  const rawConnections = Array.isArray(obj.connections) ? obj.connections : [];
  for (const rawEdge of rawConnections) {
    if (!rawEdge || typeof rawEdge !== 'object') continue;
    const edge = rawEdge as Record<string, unknown>;
    const from = typeof edge.from === 'string' ? edge.from.trim() : '';
    const to = typeof edge.to === 'string' ? edge.to.trim() : '';
    if (!usedIds.has(from) || !usedIds.has(to)) {
      warnings.push(`Dropped dangling connection '${from}' -> '${to}'.`);
      continue;
    }
    if (from === to) {
      warnings.push(`Dropped self-loop connection '${from}' -> '${to}'.`);
      continue;
    }
    const edgeKey = `${from}\u0000${to}`;
    if (seenEdges.has(edgeKey)) {
      warnings.push(`Dropped duplicate connection '${from}' -> '${to}'.`);
      continue;
    }
    seenEdges.add(edgeKey);
    connections.push({ from, to });
  }

  return { stations, connections, warnings };
}

export const LAYOUT_EXTRACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    stations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          kind: {
            type: 'STRING',
            enum: ['source', 'queue', 'processor', 'conveyor', 'rotaryTable', 'rack', 'sink'],
          },
          xNorm: { type: 'NUMBER' },
          yNorm: { type: 'NUMBER' },
          rotationDeg: { type: 'NUMBER' },
        },
        required: ['id', 'name', 'kind', 'xNorm', 'yNorm'],
      },
    },
    connections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          from: { type: 'STRING' },
          to: { type: 'STRING' },
        },
        required: ['from', 'to'],
      },
    },
  },
  required: ['stations', 'connections'],
} as const;

export async function extractLayoutFromImage(
  imageBytes: Uint8Array,
  mimeType: string,
  client: GeminiVisionClient,
): Promise<ExtractedLayout> {
  const prompt =
    'Analyze this manufacturing floorplan or workcell photo. Extract each discrete station (source, queue, processor, conveyor, rotaryTable, rack, sink) with normalized [0,1] image coordinates (xNorm, yNorm) and material-flow connections.';
  const rawJson = await client.requestStructuredJson(
    [prompt, { bytes: imageBytes, mimeType }],
    LAYOUT_EXTRACTION_SCHEMA,
  );
  return parseAndSanitizeLayoutJson(rawJson);
}
