import type { IngestionJob, IngestionLauncher } from '../application/index.ts';

export interface InProcessLauncher extends IngestionLauncher {
  // For the shutdown: what is still running dies with the process and is closed as interrupted.
  close(): Promise<void>;
}

// Good while the API keeps its CPU after answering. On Cloud Run it does not: there this port
// needs a Job. Why: docs/diseno/021-F0-18-corpus-operador.md.
export function createInProcessLauncher(options: {
  run: (job: IngestionJob) => Promise<void>;
  interrupt: (job: IngestionJob) => Promise<void>;
  onError: (error: unknown, job: IngestionJob) => void;
}): InProcessLauncher {
  const inProgress = new Map<string, IngestionJob>();
  return {
    launch: (job) => {
      if (!inProgress.has(job.ingestionId)) {
        inProgress.set(job.ingestionId, job);
        void options
          .run(job)
          .catch((error: unknown) => {
            options.onError(error, job);
          })
          .finally(() => inProgress.delete(job.ingestionId));
      }
      return Promise.resolve();
    },
    close: async () => {
      await Promise.all([...inProgress.values()].map((job) => options.interrupt(job)));
    },
  };
}
