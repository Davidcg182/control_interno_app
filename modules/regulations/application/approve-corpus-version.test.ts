import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { plantCandidates, regulationText, testSources } from './testing/index.ts';

const approval = {
  effectiveFrom: '2026-12-09',
  approvedBy: 'Operador de la plataforma',
  note: 'Carga inicial del corpus',
};

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor.'] }),
  });
  const versionId = versions.ley87 ?? '';
  return {
    regulations,
    versionId,
    approve: (input: Partial<Parameters<typeof approveCorpusVersion>[1]> = {}) =>
      approveCorpusVersion(regulations.deps, { versionId, ...approval, ...input }),
  };
}

async function ingestSecondText(regulations: Awaited<ReturnType<typeof setup>>['regulations']) {
  regulations.serve(testSources.ley87.url, regulationText({ '12': ['Texto modificado.'] }));
  const second = await ingestCorpusSource(regulations.deps, { code: 'LEY-87-1993' });
  if (!second.ok) throw new Error(second.error);
  return second.value.versionId;
}

describe('approveCorpusVersion', () => {
  it('approves a candidate with its effective date, approver and note (CA4)', async () => {
    const { regulations, versionId, approve } = await setup();

    const result = await approve({ approvedBy: '  Operador  ' });

    expect(result).toEqual({
      ok: true,
      value: { versionId, sourceCode: 'LEY-87-1993', effectiveFrom: '2026-12-09', created: true },
    });
    expect(regulations.store.approvals).toEqual([
      {
        versionId,
        sourceId: regulations.store.sources[0]?.id,
        effectiveFrom: '2026-12-09',
        approvedBy: 'Operador',
        note: 'Carga inicial del corpus',
      },
    ]);
  });

  it('answers the same approval when repeated with the same date, and rejects another date', async () => {
    const { regulations, approve } = await setup();
    await approve();

    const repeated = await approve({ note: 'otra nota' });
    const otherDate = await approve({ effectiveFrom: '2027-01-01' });

    expect(repeated.ok && repeated.value.created).toBe(false);
    expect(otherDate).toEqual({ ok: false, error: 'already_approved' });
    expect(regulations.store.approvals).toHaveLength(1);
  });

  it('rejects a new version effective on or before the current one of its source', async () => {
    const { regulations, approve } = await setup();
    await approve();
    const second = await ingestSecondText(regulations);

    const sameDay = await approveCorpusVersion(regulations.deps, {
      ...approval,
      versionId: second,
    });
    const later = await approveCorpusVersion(regulations.deps, {
      ...approval,
      versionId: second,
      effectiveFrom: '2027-01-01',
    });

    expect(sameDay).toEqual({ ok: false, error: 'effective_from_not_after_current' });
    expect(later.ok).toBe(true);
    expect(regulations.store.approvals.map((a) => a.effectiveFrom)).toEqual([
      '2026-12-09',
      '2027-01-01',
    ]);
  });

  it.each([
    ['version_not_found', { versionId: '0190f3c1-0000-7000-8000-000000000999' }],
    ['version_not_found', { versionId: 'no-existe' }],
    ['invalid_effective_date', { effectiveFrom: '2026-02-30' }],
    ['invalid_approved_by', { approvedBy: ' ' }],
    ['invalid_note', { note: '' }],
  ] as const)('rejects %s without storing', async (error, input) => {
    const { regulations, approve } = await setup();

    expect(await approve(input)).toEqual({ ok: false, error });
    expect(regulations.store.approvals).toEqual([]);
  });
});
