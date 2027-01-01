import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { listAvailableRegulations } from './list-regulations.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import { addCorpusSource } from './add-corpus-source.ts';
import { ingestCorpusFile } from './ingest-corpus-file.ts';
import {
  guideLines,
  layoutBytes,
  plantCandidates,
  regulationText,
  testGuide,
  testGuideFile,
  testOperator,
} from './testing/index.ts';

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor interno.'] }),
    dec1083: regulationText({ '2.2.21.4.9': ['Informes del jefe de control interno.'] }),
    dec648: regulationText({ '1': ['Texto del decreto modificatorio.'] }),
  });
  for (const name of ['ley87', 'dec1083'] as const) {
    await approveCorpusVersion(regulations.deps, {
      versionId: versions[name] ?? '',
      effectiveFrom: '2026-12-09',
      actor: testOperator,
      note: 'Carga inicial',
    });
  }
  await retireCorpusSource(regulations.deps, {
    code: 'LEY-87-1993',
    retiredFrom: '2027-01-01',
    actor: testOperator,
    retirementId: newId(),
    note: 'Derogada',
  });
  return { ...regulations, versions };
}

describe('listAvailableRegulations', () => {
  it('lists the national norms effective on the date, by code, without candidates', async () => {
    const regulations = await setup();

    expect(await listAvailableRegulations(regulations.deps, { asOf: '2026-12-31' })).toEqual({
      ok: true,
      value: [
        {
          code: 'DEC-1083-2015',
          title: 'Decreto 1083 de 2015',
          kind: 'decree',
          versionId: regulations.versions.dec1083,
        },
        {
          code: 'LEY-87-1993',
          title: 'Ley 87 de 1993',
          kind: 'law',
          versionId: regulations.versions.ley87,
        },
      ],
    });
  });

  it('leaves out a norm from the date it was retired (CA6)', async () => {
    const regulations = await setup();

    expect(await listAvailableRegulations(regulations.deps, { asOf: '2027-01-01' })).toEqual({
      ok: true,
      value: [expect.objectContaining({ code: 'DEC-1083-2015' })],
    });
  });

  it('rejects an invalid date', async () => {
    const regulations = await setup();

    expect(await listAvailableRegulations(regulations.deps, { asOf: '2027-02-30' })).toEqual({
      ok: false,
      error: 'invalid_as_of',
    });
  });

  it('lists an approved guide as kind guide, from its effective date', async () => {
    const regulations = await setup();
    await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...testGuide,
    });
    const ingested = await ingestCorpusFile(regulations.deps, {
      code: testGuide.code,
      ...testGuideFile,
      bytes: layoutBytes(guideLines),
    });
    if (!ingested.ok) throw new Error(ingested.error);
    await approveCorpusVersion(regulations.deps, {
      versionId: ingested.value.versionId,
      effectiveFrom: '2026-07-01',
      actor: testOperator,
      note: 'Versión 5',
    });

    const listed = await listAvailableRegulations(regulations.deps, { asOf: '2026-12-31' });

    expect(listed.ok && listed.value.map((r) => [r.code, r.kind])).toEqual([
      ['DEC-1083-2015', 'decree'],
      ['GUIA-AUD-DAFP', 'guide'],
      ['LEY-87-1993', 'law'],
    ]);
  });
});
