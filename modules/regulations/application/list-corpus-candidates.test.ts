import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { listCorpusCandidates } from './list-corpus-candidates.ts';
import { plantCandidates, regulationText } from './testing/index.ts';

describe('listCorpusCandidates', () => {
  it('lists the versions without approval with their source, date and counts', async () => {
    const { regulations, versions } = await plantCandidates({
      ley87: regulationText({ '12': ['Funciones:', 'a) Planear;', 'b) Verificar;'] }),
      dec1083: regulationText({ '2.2.21.4.9': ['Informes.'], '2.2.5.5.50': ['Vacaciones.'] }),
    });

    const candidates = await listCorpusCandidates(regulations.deps);

    expect(candidates).toEqual([
      {
        versionId: versions.ley87,
        sourceCode: 'LEY-87-1993',
        sourceTitle: 'Ley 87 de 1993',
        contentSha256: expect.any(String) as unknown,
        retrievedAt: '2026-12-09T15:00:00.000Z',
        articleCount: 1,
        chunkCount: 3,
        indexableCount: 3,
      },
      expect.objectContaining({ versionId: versions.dec1083, articleCount: 1, chunkCount: 1 }),
    ]);
  });

  it('drops a version once approved', async () => {
    const { regulations, versions } = await plantCandidates({
      ley87: regulationText({ '12': ['Funciones.'] }),
    });
    await approveCorpusVersion(regulations.deps, {
      versionId: versions.ley87 ?? '',
      effectiveFrom: '2026-12-09',
      approvedBy: 'Operador',
      note: 'Carga inicial',
    });

    expect(await listCorpusCandidates(regulations.deps)).toEqual([]);
  });
});
