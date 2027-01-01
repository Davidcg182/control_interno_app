import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { findPassages } from './find-passages.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import {
  documentActions,
  plantCandidates,
  plantHead,
  regulationText,
  testDocuments,
  testOperator,
} from './testing/index.ts';

const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';
const asOf = '2026-12-31';
const query = 'Verificar los informes de evaluación del control interno';

// The decree talks about the query in every article; the law, hardly.
async function setup(
  ley87: Record<string, string[]> = {
    '12': ['Serán funciones del auditor interno las siguientes:', 'e) Velar por las leyes;'],
    '14': ['El jefe de la unidad publicará un informe.'],
  },
) {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText(ley87),
    dec1083: regulationText(
      Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [
          `2.2.21.4.${String(i + 1)}`,
          [`Verificar los informes de evaluación del control interno número ${String(i + 1)}.`],
        ]),
      ),
    ),
  });
  for (const versionId of Object.values(versions)) {
    const approved = await approveCorpusVersion(regulations.deps, {
      versionId,
      effectiveFrom: '2026-12-09',
      actor: testOperator,
      note: 'Carga inicial',
    });
    if (!approved.ok) throw new Error(approved.error);
  }
  const find = async (codes: string[], perDocument = 2) => {
    const found = await findPassages(regulations.deps, { query, asOf, codes, perDocument });
    if (!found.ok) throw new Error(found.error);
    return found.value;
  };
  return { regulations, versions, find };
}

describe('findPassages', () => {
  it('gives each norm its own passages, so a long one does not hide the rest', async () => {
    const { find, regulations } = await setup();
    const before = regulations.store.embeddingCalls;

    const passages = await find([decree1083, law87]);

    expect(passages.map((p) => p.documentCode)).toEqual([decree1083, decree1083, law87, law87]);
    expect(regulations.store.embeddingCalls).toBe(before + 1);
  });

  it('says where each one is, which version it comes from and what it says', async () => {
    const { find, versions } = await setup();

    const passage = (await find([law87], 5)).find((p) => p.text.startsWith('e)'));

    expect(passage).toEqual({
      passageId: expect.any(String) as string,
      versionId: versions['ley87'],
      documentCode: law87,
      location: 'art. 12, lit. e)',
      citation: 'Ley 87 de 1993, art. 12, lit. e)',
      heading: 'Ley 87 de 1993 — Artículo 12',
      leadIn: 'Serán funciones del auditor interno las siguientes:',
      text: 'e) Velar por las leyes;',
    });
  });

  it('leaves the lead-in out of what is no item of a list', async () => {
    const { find } = await setup();

    const passage = (await find([law87], 5)).find((p) => p.location === 'art. 14');

    expect(passage?.text).toContain('publicará un informe');
    expect(passage).not.toHaveProperty('leadIn');
  });

  it('gives the lead-in without the notes of the publisher', async () => {
    const { find } = await setup({
      '12': ['<Artículo modificado por la Ley 1474 de 2011> Son funciones:', 'a) Velar por todo;'],
    });

    expect((await find([law87], 5)).map((p) => p.leadIn)).toContain('Son funciones:');
  });

  it('has none of a retired norm nor of the documents of an entity', async () => {
    const { find, regulations } = await setup();
    await documentActions(regulations, plantHead(regulations)).planted();
    const retired = await retireCorpusSource(regulations.deps, {
      actor: testOperator,
      retirementId: newId(),
      code: law87,
      retiredFrom: '2026-12-20',
      note: 'Derogada',
    });
    if (!retired.ok) throw new Error(retired.error);

    expect(await find([law87, testDocuments.procedure.code])).toEqual([]);
  });

  it.each(['embedding_unavailable', 'embedding_quota_exhausted'] as const)(
    'answers %s, never a partial list',
    async (failure) => {
      const { regulations } = await setup();
      regulations.embedderFails(failure);

      expect(
        await findPassages(regulations.deps, { query, asOf, codes: [law87], perDocument: 2 }),
      ).toEqual({ ok: false, error: failure });
    },
  );
});
