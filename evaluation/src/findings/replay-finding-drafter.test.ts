import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FindingProposal } from '@app/audits/application';
import { describe, expect, it } from 'vitest';
import { type EvalCase, toDraftRequest } from './eval-case.ts';
import { createReplayFindingDrafter } from './replay-finding-drafter.ts';
import { sampleCase } from './sample-case.ts';

const proposal: FindingProposal = {
  outcome: 'no_finding',
  reason: 'Los informes se radicaron dentro del plazo.',
  citations: [{ chunkId: 'F-0a01', quote: 'C-023' }],
};

const withChunkIds = (id: string, suffix: string): EvalCase => {
  const c = sampleCase();
  return { ...c, id, chunks: c.chunks.map((ch) => ({ ...ch, chunkId: `${ch.chunkId}${suffix}` })) };
};

async function outputs(files: Record<string, unknown>) {
  const dir = await mkdtemp(join(tmpdir(), 'replay-'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(
      join(dir, name),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  return dir;
}

describe('replay finding drafter', () => {
  it('answers each request with the saved output of the case that has its chunks', async () => {
    const a = withChunkIds('ca-first', 'a');
    const b = withChunkIds('cb-second', 'b');
    const other = { ...proposal, reason: 'Otra salida.' };
    const dir = await outputs({ 'ca-first.json': proposal, 'cb-second.json': other });

    const drafter = createReplayFindingDrafter(dir, [a, b]);

    expect(await drafter.draft(toDraftRequest(b))).toEqual({ ok: true, value: other });
    expect(await drafter.draft(toDraftRequest(a))).toEqual({ ok: true, value: proposal });
  });

  it('is unavailable when there is no saved output or no case with those chunks', async () => {
    const a = withChunkIds('ca-first', 'a');
    const drafter = createReplayFindingDrafter(await outputs({}), [a]);

    expect(await drafter.draft(toDraftRequest(a))).toEqual({ ok: false, error: 'unavailable' });
    expect(await drafter.draft(toDraftRequest(withChunkIds('cz-unknown', 'z')))).toEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('reports an output that is not JSON or does not match the proposal schema as invalid', async () => {
    const a = withChunkIds('ca-first', 'a');
    const b = withChunkIds('cb-second', 'b');
    const dir = await outputs({
      'ca-first.json': '{ "outcome": ',
      'cb-second.json': { ...proposal, outcome: 'finding' },
    });
    const drafter = createReplayFindingDrafter(dir, [a, b]);

    expect(await drafter.draft(toDraftRequest(a))).toEqual({ ok: false, error: 'invalid_output' });
    expect(await drafter.draft(toDraftRequest(b))).toEqual({ ok: false, error: 'invalid_output' });
  });

  it('refuses a case id that would read outside the outputs directory', () => {
    const escaping = { ...sampleCase(), id: '../secret' };

    expect(() => createReplayFindingDrafter('/tmp/outputs', [escaping])).toThrow(/outside/);
  });
});
