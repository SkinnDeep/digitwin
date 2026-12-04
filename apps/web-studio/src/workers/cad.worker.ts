import occtimportjs, { type OcctModule } from 'occt-import-js';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';
import {
  StepImportError,
  validateTessellatedMeshes,
  type TessellatedMeshPayload,
} from '../cad/stepValidation.js';

export interface CadWorkerRequest {
  id: number;
  fileBytes: Uint8Array;
}

export type CadWorkerResponse =
  | { id: number; ok: true; meshes: TessellatedMeshPayload[] }
  | { id: number; ok: false; code: 'PARSE_FAILED' | 'FALLBACK_TO_GLB'; error: string };

const workerScope = self as unknown as DedicatedWorkerGlobalScope;
let occtPromise: Promise<OcctModule> | null = null;

function getOcct(): Promise<OcctModule> {
  if (!occtPromise) {
    occtPromise = occtimportjs({ locateFile: () => wasmUrl });
  }
  return occtPromise;
}

workerScope.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  const { id, fileBytes } = event.data;
  try {
    const occt = await getOcct();
    const result = occt.ReadStepFile(fileBytes, {
      linearUnit: 'meter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.001,
      angularDeflection: 0.5,
    });
    validateTessellatedMeshes(result);

    const payloads: TessellatedMeshPayload[] = [];
    const transfers: Transferable[] = [];
    for (let i = 0; i < result.meshes.length; i++) {
      const mesh = result.meshes[i];
      const posArr = mesh.attributes?.position?.array;
      if (!posArr || posArr.length === 0) continue;

      const positions = posArr instanceof Float32Array ? new Float32Array(posArr) : Float32Array.from(posArr);
      transfers.push(positions.buffer);

      const normArr = mesh.attributes?.normal?.array;
      const normals =
        normArr && normArr.length === positions.length
          ? normArr instanceof Float32Array
            ? new Float32Array(normArr)
            : Float32Array.from(normArr)
          : null;
      if (normals) transfers.push(normals.buffer);

      const idxArr = mesh.index?.array;
      const indices =
        idxArr && idxArr.length > 0
          ? idxArr instanceof Uint32Array
            ? new Uint32Array(idxArr)
            : Uint32Array.from(idxArr)
          : null;
      if (indices) transfers.push(indices.buffer);

      payloads.push({
        name: mesh.name ?? `mesh-${i + 1}`,
        positions,
        normals,
        indices,
        color: mesh.color,
      });
    }

    workerScope.postMessage({ id, ok: true, meshes: payloads } satisfies CadWorkerResponse, transfers);
  } catch (error) {
    if (error instanceof StepImportError) {
      workerScope.postMessage({
        id,
        ok: false,
        code: error.code,
        error: error.message,
      } satisfies CadWorkerResponse);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    workerScope.postMessage({
      id,
      ok: false,
      code: 'PARSE_FAILED',
      error: message,
    } satisfies CadWorkerResponse);
  }
};
