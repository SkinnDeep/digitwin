import { describe, expect, it } from 'vitest';
import { LayoutParseError, parseAndSanitizeLayoutJson } from '../src/layoutExtractor.js';

describe('parseAndSanitizeLayoutJson', () => {
  it('strips markdown code fences, clamps [0,1] coords, maps unknown kinds, and drops dangling edges', () => {
    const fenced =
      '```json\n' +
      JSON.stringify({
        stations: [
          { id: 's1', name: 'In', kind: 'source', xNorm: -0.2, yNorm: 0.5 },
          { id: 's1', name: 'Dup', kind: 'unknown_robot', xNorm: 1.5, yNorm: 0.4 },
        ],
        connections: [
          { from: 's1', to: 's1_2' },
          { from: 's1', to: 'nonexistent' },
        ],
      }) +
      '\n```';
    const parsed = parseAndSanitizeLayoutJson(fenced);
    expect(parsed.stations).toHaveLength(2);
    expect(parsed.stations[0].xNorm).toBe(0);
    expect(parsed.stations[1].xNorm).toBe(1);
    expect(parsed.stations[1].kind).toBe('processor'); // safe fallback
    expect(parsed.connections).toEqual([{ from: 's1', to: 's1_2' }]);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it('throws descriptive LayoutParseError on unrecoverable malformed JSON', () => {
    expect(() => parseAndSanitizeLayoutJson('{ "stations": [')).toThrow(LayoutParseError);
    expect(() => parseAndSanitizeLayoutJson('{ "stations": [')).toThrow(/invalid layout json/i);
  });
});
