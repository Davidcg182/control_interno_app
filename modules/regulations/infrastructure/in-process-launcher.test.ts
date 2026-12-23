import { describe, expect, it, vi } from 'vitest';
import { createInProcessLauncher } from './in-process-launcher.ts';

const job = { entityId: 'entity', ingestionId: 'ingestion' };

function setup() {
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const run = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  const interrupt = vi.fn(() => Promise.resolve());
  const onError = vi.fn();
  return {
    launcher: createInProcessLauncher({ run, interrupt, onError }),
    pending,
    run,
    interrupt,
    onError,
  };
}

describe('in-process ingestion launcher', () => {
  it('answers before the ingestion ends, and does not launch it again meanwhile', async () => {
    const { launcher, run } = setup();

    await launcher.launch(job);
    await launcher.launch(job);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(job);
  });

  it('reports the error of an ingestion with its id, without breaking the process', async () => {
    const { launcher, pending, onError } = setup();
    const error = new Error('boom');
    await launcher.launch(job);

    pending[0]?.reject(error);
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(error, job);
    });
  });

  it('marks as interrupted, when it closes, only what is still in progress (V4)', async () => {
    const { launcher, pending, interrupt } = setup();
    const other = { ...job, ingestionId: 'other' };
    await launcher.launch(job);
    await launcher.launch(other);
    pending[0]?.resolve();
    await new Promise((resolve) => setImmediate(resolve));

    await launcher.close();

    expect(interrupt.mock.calls).toEqual([[other]]);
  });
});
