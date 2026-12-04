import { SimWorkerClient } from '@digitwin/des-core';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { poseBufferStore } from './state/poseBufferStore.js';
import { useStudioStore } from './state/studioStore.js';

function StudioShell() {
  const document = useStudioStore((state) => state.document);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const worker = new Worker(new URL('./workers/sim.worker.ts', import.meta.url), { type: 'module' });
    const client = new SimWorkerClient(worker);
    worker.onerror = (event) => setError(event.message || 'The simulation worker failed to start.');
    const unsubscribe = client.subscribe((message) => {
      switch (message.type) {
        case 'POSE_FRAME':
          poseBufferStore.updateFrame(message.simTime, message.buffer);
          break;
        case 'KPI_SNAPSHOT':
          useStudioStore.getState().applyKpiSnapshot(message.snapshot);
          break;
        case 'ERROR':
          setError(message.message);
          break;
      }
    });
    client.send({ type: 'LOAD_MODEL', model: document });

    return () => {
      unsubscribe();
      worker.terminate();
    };
  }, [document]);

  return (
    <main>
      <h1>{document.metadata.name}</h1>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StudioShell />);
