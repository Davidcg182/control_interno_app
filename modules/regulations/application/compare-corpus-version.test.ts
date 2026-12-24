import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { compareCorpusVersion } from './compare-corpus-version.ts';
import { dismissCorpusVersion } from './dismiss-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { plantCandidates, regulationText, testOperator, testSources } from './testing/index.ts';

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '1': ['Definición.'], '12': ['Funciones.'] }),
  });
  const { deps } = regulations;
  return {
    regulations,
    first: versions.ley87 ?? '',
    ingest: async (articles: Record<string, string[]>) => {
      regulations.serve(testSources.ley87.url, regulationText(articles));
      const ingested = await ingestCorpusSource(deps, { code: testSources.ley87.code });
      if (!ingested.ok) throw new Error(ingested.error);
      return ingested.value.versionId;
    },
    approve: async (versionId: string, effectiveFrom: string) => {
      const approved = await approveCorpusVersion(deps, {
        actor: testOperator,
        versionId,
        effectiveFrom,
        note: 'Carga',
      });
      if (!approved.ok) throw new Error(approved.error);
    },
    dismiss: (versionId: string) =>
      dismissCorpusVersion(deps, { actor: testOperator, versionId, note: 'Mal leída' }),
    compare: async (versionId: string) => {
      const compared = await compareCorpusVersion(deps, { actor: testOperator, versionId });
      if (!compared.ok) throw new Error(compared.error);
      return compared.value;
    },
  };
}

describe('compareCorpusVersion', () => {
  it('shows everything as added when the source has no approved version (CA7)', async () => {
    const s = await setup();

    const comparison = await s.compare(s.first);

    expect(comparison).toMatchObject({
      source: { code: 'LEY-87-1993', title: 'Ley 87 de 1993', url: testSources.ley87.url },
      version: { versionId: s.first, status: 'candidate', articleCount: 2 },
      units: [
        { change: 'added', after: expect.stringContaining('Definición.') as string },
        { change: 'added', after: expect.stringContaining('Funciones.') as string },
      ],
    });
    expect(comparison.base).toBeUndefined();
  });

  it('compares a candidate with the last approved version, not with another candidate (CA7)', async () => {
    const s = await setup();
    await s.approve(s.first, '2026-12-09');
    await s.ingest({ '1': ['Otra candidata.'] });
    const candidate = await s.ingest({ '1': ['Definición nueva.'], '12': ['Funciones.'] });

    const comparison = await s.compare(candidate);

    expect(comparison.base).toEqual({
      versionId: s.first,
      effectiveFrom: '2026-12-09',
      articlePrefixes: [],
    });
    expect(comparison.units.map((u) => u.change)).toEqual(['changed', 'same']);
    expect(comparison.units[0]?.before).toContain('Definición.');
  });

  it('compares with the scheduled version when there is one', async () => {
    const s = await setup();
    await s.approve(s.first, '2026-12-09');
    const scheduled = await s.ingest({ '1': ['Programada.'] });
    await s.approve(scheduled, '2027-06-01');

    expect((await s.compare(await s.ingest({ '1': ['Tercera.'] }))).base?.versionId).toBe(
      scheduled,
    );
  });

  it('compares an approved version with the one before it', async () => {
    const s = await setup();
    await s.approve(s.first, '2026-12-09');
    const second = await s.ingest({ '1': ['Definición nueva.'] });
    await s.approve(second, '2027-01-01');

    expect(await s.compare(second)).toMatchObject({
      base: { versionId: s.first },
      version: { status: 'approved' },
    });
    expect((await s.compare(s.first)).base).toBeUndefined();
  });

  it('shows as added and removed what the scope brought in and left out (CA8)', async () => {
    const s = await setup();
    const load = async (articlePrefixes: string[]) => {
      const loaded = await ingestCorpusSource(s.regulations.deps, {
        code: testSources.ley87.code,
        articlePrefixes,
      });
      if (!loaded.ok) throw new Error(loaded.error);
      return loaded.value.versionId;
    };
    const base = await load(['1']);
    await s.approve(base, '2026-12-09');

    const comparison = await s.compare(await load(['12']));

    expect(comparison.version.articlePrefixes).toEqual(['12']);
    expect(comparison.base).toEqual({
      versionId: base,
      effectiveFrom: '2026-12-09',
      articlePrefixes: ['1'],
    });
    expect(comparison.units).toMatchObject([
      { unit: { article: '12' }, change: 'added' },
      { unit: { article: '1' }, change: 'removed' },
    ]);
  });

  it('tells that a version was dismissed', async () => {
    const s = await setup();
    await s.dismiss(s.first);

    expect((await s.compare(s.first)).version.status).toBe('dismissed');
  });

  it.each([
    ['forbidden', { actor: { ...testOperator, capabilities: [] } }],
    ['version_not_found', { versionId: '0190f3c1-0000-7000-8000-000000000999' }],
    ['version_not_found', { versionId: 'no-existe' }],
  ] as const)('answers %s', async (error, input) => {
    const { regulations, first } = await setup();

    expect(
      await compareCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId: first,
        ...input,
      }),
    ).toEqual({ ok: false, error });
  });
});
