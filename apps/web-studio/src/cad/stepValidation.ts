export type StepImportErrorCode = 'PARSE_FAILED' | 'FALLBACK_TO_GLB';

export interface OcctMeshLike {
  name?: string;
  color?: [number, number, number];
  attributes?: {
    position?: { array?: ArrayLike<number> };
    normal?: { array?: ArrayLike<number> };
  };
  index?: { array?: ArrayLike<number> };
}

export interface OcctImportResultLike {
  success: boolean;
  meshes: OcctMeshLike[];
}

export interface TessellatedMeshPayload {
  name: string;
  positions: Float32Array;
  normals: Float32Array | null;
  indices: Uint32Array | null;
  color?: [number, number, number];
}

export class StepImportError extends Error {
  readonly code: StepImportErrorCode;

  constructor(code: StepImportErrorCode, message: string) {
    super(message);
    this.name = 'StepImportError';
    this.code = code;
  }
}

/**
 * Guards against empty/zero-vertex or non-finite occt-import-js tessellation output (AWS VAMS #1734).
 */
export function validateTessellatedMeshes(result: OcctImportResultLike): void {
  if (!result.success) {
    throw new StepImportError('PARSE_FAILED', 'Failed to parse STEP/IGES CAD geometry.');
  }

  if (!Array.isArray(result.meshes) || result.meshes.length === 0) {
    throw new StepImportError(
      'FALLBACK_TO_GLB',
      'STEP tessellation produced 0 meshes. For large or complex assemblies, convert to .glb before importing.',
    );
  }

  let totalCoords = 0;
  for (const mesh of result.meshes) {
    const posArray = mesh.attributes?.position?.array;
    if (!posArray || posArray.length === 0) continue;
    if (posArray.length % 3 !== 0) {
      throw new StepImportError(
        'FALLBACK_TO_GLB',
        'STEP mesh vertex buffer length is not divisible by 3. Convert the assembly to .glb and retry.',
      );
    }
    for (let i = 0; i < posArray.length; i++) {
      if (!Number.isFinite(posArray[i])) {
        throw new StepImportError(
          'FALLBACK_TO_GLB',
          'STEP mesh contains non-finite vertex coordinates. Convert the assembly to .glb and retry.',
        );
      }
    }
    totalCoords += posArray.length;
  }

  // At least 1 triangle (3 vertices = 9 coordinates)
  if (totalCoords < 9) {
    throw new StepImportError(
      'FALLBACK_TO_GLB',
      'STEP tessellation produced fewer than 3 valid vertices. Convert the assembly to .glb before importing.',
    );
  }
}
