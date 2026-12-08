import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { StepImportError, type TessellatedMeshPayload } from './stepValidation.js';

function toUint32Array(arr: ArrayLike<number>): Uint32Array {
  if (arr instanceof Uint32Array) return new Uint32Array(arr);
  const out = new Uint32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[i]!;
  return out;
}

function toFloat32Array(arr: ArrayLike<number>): Float32Array {
  if (arr instanceof Float32Array) return new Float32Array(arr);
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[i]!;
  return out;
}

function extractMaterialColor(material: THREE.Material | THREE.Material[]): [number, number, number] | undefined {
  const mat = Array.isArray(material) ? material[0] : material;
  if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
    return [mat.color.r, mat.color.g, mat.color.b];
  }
  return undefined;
}

/**
 * Parses a binary `.glb` or self-contained `.gltf` buffer into tessellated viewport payloads.
 */
export function loadGlbFile(fileBytes: Uint8Array): Promise<TessellatedMeshPayload[]> {
  const loader = new GLTFLoader();
  const copy = new Uint8Array(fileBytes);
  return new Promise((resolve, reject) => {
    loader.parse(
      copy.buffer,
      '',
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const meshes: TessellatedMeshPayload[] = [];
        let index = 0;

        gltf.scene.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
          const geom = obj.geometry.clone();
          geom.applyMatrix4(obj.matrixWorld);
          const posAttr = geom.getAttribute('position');
          if (!posAttr || posAttr.count === 0) {
            geom.dispose();
            return;
          }
          if (!geom.getAttribute('normal')) {
            geom.computeVertexNormals();
          }
          const normAttr = geom.getAttribute('normal');
          const idxAttr = geom.getIndex();

          meshes.push({
            name: obj.name || `glb-mesh-${++index}`,
            positions: toFloat32Array(posAttr.array),
            normals: normAttr ? toFloat32Array(normAttr.array) : null,
            indices: idxAttr ? toUint32Array(idxAttr.array) : null,
            color: extractMaterialColor(obj.material),
          });
          geom.dispose();
        });

        if (meshes.length === 0) {
          reject(new StepImportError('PARSE_FAILED', 'GLB/glTF file contained 0 valid meshes.'));
          return;
        }
        resolve(meshes);
      },
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        reject(new StepImportError('PARSE_FAILED', msg || 'Failed to parse GLB/glTF CAD asset.'));
      },
    );
  });
}
