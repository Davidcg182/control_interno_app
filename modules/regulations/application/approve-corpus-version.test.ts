import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { dismissCorpusVersion } from './dismiss-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { plantCandidates, regulationText, testOperator, testSources } from './testing/index.ts';

const approval = { effectiveFrom: '2026-12-09', note: 'Carga inicial del corpus' };

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor.'] }),
  });
  const versionId = versions.ley87 ?? '';
  return {
    regulations,
    versionId,
    approve: (input: Partial<Parameters<typeof approveCorpusVersion>[1]> = {}) =>
      approveCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId,
        ...approval,
        correlationId: 'req-0123456789',
        ...input,
      }),
    dismiss: () =>
      dismissCorpusVersion(regulations.deps, { actor: testOperator, versionId, note: 'Mal leída' }),
  };
}

async function ingestSecondText(regulations: Awaited<ReturnType<typeof setup>>['regulations']) {
  regulations.serve(testSources.ley87.url, regulationText({ '12': ['Texto modificado.'] }));
  const second = await ingestCorpusSource(regulations.deps, { code: 'LEY-87-1993' });
  if (!second.ok) throw new Error(second.error);
  return second.value.versionId;
}

describe('approveCorpusVersion', () => {
  it('approves a candidate signed by the operator, with its effective date and note (CA7, CA10)', async () => {
    const { regulations, versionId, approve } = await setup();

    const result = await approve({ note: '  Carga inicial del corpus ' });

    expect(result).toEqual({
      ok: true,
      value: { versionId, sourceCode: 'LEY-87-1993', effectiveFrom: '2026-12-09' },
    });
    expect(regulations.store.approvals).toEqual([
      {
        versionId,
        sourceId: regulations.store.sources[0]?.id,
        effectiveFrom: '2026-12-09',
        approvedBy: testOperator.displayName,
        approvedByUserId: testOperator.userId,
        note: 'Carga inicial del corpus',
      },
    ]);
    expect(regulations.activityOf('regulations:version:approved')).toEqual([
      {
        id: versionId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:version:approved',
        subject: { type: 'corpus_version', id: versionId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('answers the same approval when repeated with the same date, and rejects another date', async () => {
    const { regulations, approve } = await setup();
    await approve();

    const repeated = await approve({ note: 'otra nota' });
    const otherDate = await approve({ effectiveFrom: '2027-01-01' });

    expect(repeated.ok).toBe(true);
    expect(otherDate).toEqual({ ok: false, error: 'already_approved' });
    expect(regulations.store.approvals.map((a) => a.note)).toEqual([approval.note]);
    expect(regulations.activityOf('regulations:version:approved')).toHaveLength(1);
  });

  it('completes the activity log on a retry, only for who signed the approval', async () => {
    const { regulations, approve } = await setup();
    regulations.activityLogFails();
    await expect(approve()).rejects.toThrow();
    const other = { ...testOperator, userId: '0190f3c1-0000-7000-8000-0000000000bb' };

    expect((await approve({ actor: other })).ok).toBe(true);
    expect(regulations.activityOf('regulations:version:approved')).toEqual([]);
    await approve();

    expect(regulations.activityOf('regulations:version:approved').map((e) => e.recordedBy)).toEqual(
      [testOperator.userId],
    );
  });

  it('rejects a new version effective on or before the current one of its source', async () => {
    const { regulations, approve } = await setup();
    await approve();
    const second = await ingestSecondText(regulations);

    const sameDay = await approve({ versionId: second });
    const later = await approve({ versionId: second, effectiveFrom: '2027-01-01' });

    expect(sameDay).toEqual({ ok: false, error: 'effective_from_not_after_current' });
    expect(later.ok).toBe(true);
    expect(regulations.store.approvals.map((a) => a.effectiveFrom)).toEqual([
      '2026-12-09',
      '2027-01-01',
    ]);
  });

  it('never approves a dismissed version, also when the dismissal wins the race (CA7)', async () => {
    const { regulations, approve, dismiss } = await setup();
    const { corpus } = regulations.deps;
    const saveApproval = corpus.saveApproval.bind(corpus);
    corpus.saveApproval = async (requested) => {
      await dismiss();
      return saveApproval(requested);
    };

    expect(await approve()).toEqual({ ok: false, error: 'version_dismissed' });
    expect(await approve()).toEqual({ ok: false, error: 'version_dismissed' });
    expect(regulations.store.approvals).toEqual([]);
    expect(regulations.activityOf('regulations:version:approved')).toEqual([]);
  });

  it.each([
    ['forbidden', { actor: { ...testOperator, capabilities: [] } }],
    ['version_not_found', { versionId: '0190f3c1-0000-7000-8000-000000000999' }],
    ['version_not_found', { versionId: 'no-existe' }],
    ['invalid_effective_date', { effectiveFrom: '2026-02-30' }],
    ['invalid_note', { note: '' }],
  ] as const)('rejects %s without storing', async (error, input) => {
    const { regulations, approve } = await setup();

    expect(await approve(input)).toEqual({ ok: false, error });
    expect(regulations.store.approvals).toEqual([]);
  });
});
