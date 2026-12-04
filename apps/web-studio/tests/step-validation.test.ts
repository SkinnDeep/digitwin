import { describe, expect, it } from 'vitest';
import { StepImportError, validateTessellatedMeshes } from '../src/cad/stepValidation.js';

describe('validateTessellatedMeshes', () => {
  it('throws FALLBACK_TO_GLB on zero-vertex occt-import-js output (AWS VAMS #1734)', () => {
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: new Float32Array(0) } } }] }),
    ).toThrow(StepImportError);
    try {
      validateTessellatedMeshes({ success: true, meshes: [] });
    } catch (e) {
      expect((e as StepImportError).code).toBe('FALLBACK_TO_GLB');
    }
  });

  it('rejects NaN vertex coordinates and accepts valid non-empty triangles', () => {
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: [0, Number.NaN, 1] } } }] }),
    ).toThrow(StepImportError);
    expect(() =>
      validateTessellatedMeshes({ success: true, meshes: [{ attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } } }] }),
    ).not.toThrow();
  });

  it('throws PARSE_FAILED when occt-import-js reports success: false', () => {
    try {
      validateTessellatedMeshes({ success: false, meshes: [] });
      expect.unreachable('Expected PARSE_FAILED error');
    } catch (e) {
      expect(e).toBeInstanceOf(StepImportError);
      expect((e as StepImportError).code).toBe('PARSE_FAILED');
    }
  });
});
