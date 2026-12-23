import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { dismissCorpusVersion } from './dismiss-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { plantCandidates, regulationText, testOperator, testSources } from './testing/index.ts';

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor.'] }),
  });
  const versionId = versions.ley87 ?? '';
  return {
    regulations,
    versionId,
    dismiss: (input: Partial<Parameters<typeof dismissCorpusVersion>[1]> = {}) =>
      dismissCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId,
        note: 'Versión mal escrita',
        correlationId: 'req-0123456789',
        ...input,
      }),
    approve: () =>
      approveCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId,
        effectiveFrom: '2026-12-09',
        note: 'Carga inicial',
      }),
  };
}

describe('dismissCorpusVersion', () => {
  it('dismisses a candidate, signed and with its reason, once in the activity log (CA8, CA10)', async () => {
    const { regulations, versionId, dismiss } = await setup();

    const result = await dismiss({ note: ' Versión mal escrita ' });
    const repeated = await dismiss({ note: 'otra' });

    expect(result).toEqual({ ok: true, value: { versionId, sourceCode: 'LEY-87-1993' } });
    expect(repeated).toEqual(result);
    expect(regulations.store.dismissals).toEqual([
      {
        versionId,
        sourceId: regulations.store.sources[0]?.id,
        dismissedBy: testOperator.displayName,
        dismissedByUserId: testOperator.userId,
        note: 'Versión mal escrita',
      },
    ]);
    expect(regulations.activityOf('regulations:version:dismissed')).toEqual([
      {
        id: versionId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:version:dismissed',
        subject: { type: 'corpus_version', id: versionId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('lets the same text be loaded again as another candidate (CA8)', async () => {
    const { regulations, versionId, dismiss } = await setup();
    await dismiss();

    const again = await ingestCorpusSource(regulations.deps, { code: testSources.ley87.code });

    expect(again).toMatchObject({ ok: true, value: { status: 'created' } });
    expect(again.ok && again.value.versionId).not.toBe(versionId);
  });

  it('never dismisses an approved version, also when the approval wins the race (CA7)', async () => {
    const { regulations, dismiss, approve } = await setup();
    const { corpus } = regulations.deps;
    const saveDismissal = corpus.saveDismissal.bind(corpus);
    corpus.saveDismissal = async (requested) => {
      await approve();
      return saveDismissal(requested);
    };

    expect(await dismiss()).toEqual({ ok: false, error: 'already_approved' });
    expect(await dismiss()).toEqual({ ok: false, error: 'already_approved' });
    expect(regulations.store.dismissals).toEqual([]);
    expect(regulations.activityOf('regulations:version:dismissed')).toEqual([]);
  });

  it.each([
    ['forbidden', { actor: { ...testOperator, capabilities: [] } }],
    ['version_not_found', { versionId: '0190f3c1-0000-7000-8000-000000000999' }],
    ['version_not_found', { versionId: 'no-existe' }],
    ['invalid_note', { note: ' ' }],
    ['invalid_note', { note: 'x'.repeat(501) }],
  ] as const)('rejects %s without storing', async (error, input) => {
    const { regulations, dismiss } = await setup();

    expect(await dismiss(input)).toEqual({ ok: false, error });
    expect(regulations.store.dismissals).toEqual([]);
  });
});
