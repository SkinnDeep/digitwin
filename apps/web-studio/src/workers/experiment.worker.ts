import { runExperiment, type ExperimentConfig, type ExperimentResult, type SimModelDocument } from '@digitwin/des-core';

export interface ExperimentWorkerRequest {
  id: number;
  document: SimModelDocument;
  config: ExperimentConfig;
}

export type ExperimentWorkerResponse =
  | { id: number; ok: true; result: ExperimentResult }
  | { id: number; ok: false; error: string };

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<ExperimentWorkerRequest>) => {
  const { id, document, config } = event.data;
  try {
    const result = runExperiment(document, config);
    workerScope.postMessage({ id, ok: true, result } satisfies ExperimentWorkerResponse);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    workerScope.postMessage({ id, ok: false, error: message } satisfies ExperimentWorkerResponse);
  }
};
