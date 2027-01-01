import { describeAuditRegulationsContract } from '@app/audits/application/testing';
import { newEntityId, runtimeDatabase } from '@app/database/testing';
import { makePdf, text } from '@app/documents/testing/pdf';
import { ok } from '@app/kernel/result';
import { corpusRetrievalProfile, type SourceFetcher } from '@app/regulations/application';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { auditRegulationsOf, composeRegulations } from './composition-root.ts';
import { corpusPlanter, wordEmbedder } from './testing/plant-corpus.ts';
import { documentPlanter } from './testing/plant-documents.ts';

const { db, close } = runtimeDatabase();

afterAll(close);

// Codes unique to this file: the integration database is shared by every test file.
const number = (base: number) => String(base + (process.pid % 99));
const chosen = { number: number(700), year: '1993' };
const notChosen = { number: number(800), year: '2011' };
const codeOf = (n: typeof chosen) => `LEY-${n.number}-${n.year}`;
const titleOf = (n: typeof chosen) => `Ley ${n.number} de ${n.year}`;
const urlOf = (n: typeof chosen) =>
  `https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_${n.number}_${n.year}.htm`;

const latin1 = (html: string) => Uint8Array.from(html, (c) => c.charCodeAt(0));
const pageOf = (n: typeof chosen) =>
  latin1(`<html><body><!--Inicio documento-->
<p class="centrado">LEY ${n.number} DE ${n.year}</p>
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o. FUNCIONES.</A> Son funciones de la oficina de control interno evaluar el sistema.</p>
<!--Fin documento--></body></html>`);

const fetcher: SourceFetcher = {
  isAllowed: (u) =>
    ['https://cancilleria.gov.co/', 'https://www.funcionpublica.gov.co/'].some((host) =>
      u.startsWith(host),
    ),
  fetch: (url) =>
    Promise.resolve(
      ok({ bytes: pageOf(url === urlOf(chosen) ? chosen : notChosen), contentType: 'text/html' }),
    ),
};
// The bag of words is not on the scale of the threshold calibrated with Gemini.
const profile = { ...corpusRetrievalProfile, id: 'test-fake-words', minSimilarity: 0.2 };
const objectStorage = testObjectStorage();
const regulations = composeRegulations(db, objectStorage, wordEmbedder, fetcher, profile);
const corpus = corpusPlanter({ db, objectStorage, embedder: wordEmbedder, fetcher });
const documents = documentPlanter({ db, objectStorage, embedder: wordEmbedder });
const entityDocumentCode = `PR-EM-${number(100)}`;

async function plantNorm(n: typeof chosen) {
  const { add, load, approve } = await corpus;
  await add({ code: codeOf(n), title: titleOf(n), kind: 'law', url: urlOf(n) });
  await approve((await load(codeOf(n))).versionId, '2026-12-01');
}

async function plantEntityDocument() {
  const pdf = await makePdf([
    {
      lines: [
        text(60, 60, '1. OBJETIVO', { bold: true }),
        text(60, 80, 'Establecer las funciones de la oficina de control interno.'),
        text(60, 110, '2. ALCANCE', { bold: true }),
        text(60, 130, 'Aplica a todas las auditorías internas de la entidad.'),
      ],
    },
  ]);
  const { register } = await documents;
  await register({
    code: entityDocumentCode,
    title: 'Procedimiento de auditorías internas',
    kind: 'procedure',
    officialVersion: '01',
    effectiveFrom: '2026-12-01',
    bytes: pdf,
  });
}

const guide = { code: `GUIA-AUD-${number(400)}`, title: 'Guía de prueba de auditoría' };

async function plantGuide() {
  const { add, load, approve } = await corpus;
  await add({
    ...guide,
    kind: 'guide',
    url: 'https://www.funcionpublica.gov.co/eva_/publicaciones',
  });
  const pdf = await makePdf([
    { lines: [text(51, 100, guide.title, { size: 28 })] },
    {
      lines: [
        text(51, 107, 'Introducción', { size: 28 }),
        text(51, 200, 'Las funciones de la oficina de control interno se planean por riesgos.'),
      ],
    },
    { lines: [text(51, 107, 'Anexos', { size: 28 })] },
  ]);
  const file = { officialVersion: '5', sourceFile: 'Guia.pdf', bytes: pdf };
  await approve((await load(guide.code, file)).versionId, '2026-12-01');
}

let planted: Promise<void> | undefined;
const plantOnce = () => {
  planted ??= (async () => {
    await plantNorm(chosen);
    await plantNorm(notChosen);
    await plantEntityDocument();
    await plantGuide();
  })();
  return planted;
};

describeAuditRegulationsContract('regulations through the composition root (CA9)', async () => {
  await plantOnce();
  return {
    regulations: auditRegulationsOf(regulations),
    fixture: {
      asOf: '2026-12-12',
      entityId: (await documents).entityId,
      otherEntityId: newEntityId(),
      chosen: { code: codeOf(chosen), title: titleOf(chosen) },
      notChosen: { code: codeOf(notChosen), title: titleOf(notChosen) },
      entityDocumentCode,
      query: 'funciones de la oficina de control interno',
      referenceToNotChosen: `artículo 1 de la ${titleOf(notChosen)}`,
    },
  };
});

describe('a national guide through the composition root (F0-14, CA6)', () => {
  it('is offered among the available regulations and cited by its title and version when chosen', async () => {
    await plantOnce();
    const port = auditRegulationsOf(regulations);

    expect(await port.listAvailable({ asOf: '2026-12-12' })).toContainEqual({
      ...guide,
      versionId: expect.any(String) as string,
    });
    const found = await port.search({
      entityId: (await documents).entityId,
      query: 'funciones de la oficina de control interno',
      asOf: '2026-12-12',
      codes: [guide.code],
    });
    // The entity documents come along with the chosen norms; the Guide ranks first here.
    const sources = found.ok && found.value.outcome === 'source' ? found.value.sources : [];
    expect(sources[0]).toMatchObject({
      documentCode: guide.code,
      citation: `${guide.title} v5, Introducción, p. 2`,
    });
  });
});
