import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { childrenOf } from '../test/isolation/children.ts';
import { type IsolationLimits, readIsolated } from './isolated-reader.ts';

const hostile = new URL('../test/isolation/hostile-process.ts', import.meta.url);
const limits: IsolationLimits = { timeoutMs: 30_000, maxMemoryMb: 512, turnTimeoutMs: 30_000 };
const read = (behavior: string, overrides: Partial<IsolationLimits> = {}, path?: string) =>
  readIsolated({ behavior, path }, { ...limits, ...overrides }, hostile);
const unreadable = { ok: false, error: 'unreadable' };

describe('readIsolated', { timeout: 60_000 }, () => {
  it('gives the answer of the process, which is gone by then', async () => {
    expect(await read('answers')).toEqual({ ok: true, value: 'read' });
    expect(childrenOf(process.pid)).toEqual([]);
  });

  it.each(['fills buffers', 'fills the heap'])(
    'stops a read that %s over the memory limit (CA10)',
    async (behavior) => {
      expect(await read(behavior)).toEqual(unreadable);
      expect(childrenOf(process.pid)).toEqual([]);
    },
  );

  it('stops a read that never ends, without blocking this process (CA10)', async () => {
    let ticks = 0;
    const ticking = setInterval(() => (ticks += 1), 20);

    expect(await read('never ends', { timeoutMs: 1_500 })).toEqual({ ok: false, error: 'timeout' });

    clearInterval(ticking);
    expect(ticks).toBeGreaterThan(10);
    expect(childrenOf(process.pid)).toEqual([]);
  });

  it.each(['crashes', 'fails'])('answers unreadable when the process %s', async (behavior) => {
    expect(await read(behavior)).toEqual(unreadable);
  });

  it('reads one at a time: the second waits for its turn', async () => {
    const order: string[] = [];
    const first = read('never ends', { timeoutMs: 1_500 }).then(() => order.push('first'));
    const second = read('answers').then((answer) => {
      order.push('second');
      return answer;
    });

    await expect.poll(() => childrenOf(process.pid)).toHaveLength(1);
    expect(order).toEqual([]);
    expect(await second).toEqual({ ok: true, value: 'read' });
    await first;
    expect(order).toEqual(['first', 'second']);
  });

  it('answers busy when the turn does not come in time, and leaves the queue', async () => {
    const first = read('never ends', { timeoutMs: 1_500 });

    expect(await read('answers', { turnTimeoutMs: 50 })).toEqual({ ok: false, error: 'busy' });

    await first;
    expect(await read('answers')).toEqual({ ok: true, value: 'read' });
  });

  it('hides the environment and every file but its own code', async () => {
    process.env.ISOLATION_PROBE = 'secret';
    const repository = fileURLToPath(new URL('../../../', import.meta.url));

    expect(await read('reads its environment')).toEqual({ ok: true, value: [] });
    for (const path of [`${repository}README.md`, `${repository}.env`, '/etc/hostname']) {
      expect(await read('reads a file', {}, path)).toEqual(unreadable);
    }
    expect(await read('reads a file', {}, fileURLToPath(hostile))).toMatchObject({ ok: true });
    delete process.env.ISOLATION_PROBE;
  });

  it('leaves no process behind when the server stops in the middle of a read', async () => {
    const script = fileURLToPath(new URL('../test/isolation/abandoned-read.ts', import.meta.url));

    const { stdout } = await promisify(execFile)(process.execPath, [script]);

    const child = stdout.trim();
    expect(child).toMatch(/^\d+$/);
    await expect.poll(() => existsSync(`/proc/${child}`), { timeout: 10_000 }).toBe(false);
  });
});
