import type { CadWorkerRequest, CadWorkerResponse } from '../workers/cad.worker.js';
import { StepImportError, type TessellatedMeshPayload } from './stepValidation.js';

let cadWorker: Worker | null = null;
let nextRequestId = 0;

function getCadWorker(): Worker {
  if (!cadWorker) {
    cadWorker = new Worker(new URL('../workers/cad.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return cadWorker;
}

/**
 * Tessellates a STEP file off the main thread in `cad.worker.ts` and validates non-empty geometry.
 */
export function loadStepFileInWorker(fileBytes: Uint8Array): Promise<TessellatedMeshPayload[]> {
  if (typeof Worker === 'undefined') {
    return Promise.reject(
      new StepImportError('PARSE_FAILED', 'Web Workers are unavailable in this environment.'),
    );
  }

  const worker = getCadWorker();
  const id = ++nextRequestId;
  const copy = new Uint8Array(fileBytes);

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    const onMessage = (event: MessageEvent<CadWorkerResponse>) => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.ok) {
        resolve(event.data.meshes);
      } else {
        reject(new StepImportError(event.data.code, event.data.error));
      }
    };

    const onError = (event: ErrorEvent) => {
      cleanup();
      reject(new StepImportError('PARSE_FAILED', event.message || 'CAD worker crashed while parsing STEP file.'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({ id, fileBytes: copy } satisfies CadWorkerRequest, [copy.buffer]);
  });
}
