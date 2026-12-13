import { describeAuditRegulationsContract } from '@app/audits/application/testing';
import { newEntityId, runtimeDatabase } from '@app/database/testing';
import { makePdf, text } from '@app/documents/testing/pdf';
import { ok } from '@app/kernel/result';
import {
  corpusRetrievalProfile,
  type EmbeddingModel,
  type SourceFetcher,
} from '@app/regulations/application';
import { wordVector } from '@app/regulations/application/testing';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll } from 'vitest';
import { auditRegulationsOf, composeRegulations } from './composition-root.ts';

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
  isAllowed: (u) => u.startsWith('https://cancilleria.gov.co/'),
  fetch: (url) =>
    Promise.resolve(
      ok({ bytes: pageOf(url === urlOf(chosen) ? chosen : notChosen), contentType: 'text/html' }),
    ),
};
// Bag of words padded to the 768 dimensions of the real column.
const padded = (value: string) => [...wordVector(value), ...new Array<number>(768 - 64).fill(0)];
const embedder: EmbeddingModel = {
  model: 'fake-words',
  dimensions: 768,
  embedDocuments: (inputs) =>
    Promise.resolve(ok(inputs.map((i) => padded(`${i.title} ${i.text}`)))),
  embedQuery: (query) => Promise.resolve(ok(padded(query))),
};

// The bag of words is not on the scale of the threshold calibrated with Gemini.
const profile = { ...corpusRetrievalProfile, id: 'test-fake-words', minSimilarity: 0.2 };
const regulations = composeRegulations(db, testObjectStorage(), embedder, fetcher, profile);
const entityId = newEntityId();
const entityDocumentCode = `PR-EM-${number(100)}`;

async function plantNorm(n: typeof chosen) {
  const added = await regulations.addCorpusSource({
    code: codeOf(n),
    title: titleOf(n),
    kind: 'law',
    url: urlOf(n),
    articlePrefixes: [],
  });
  if (!added.ok) throw new Error(added.error);
  const ingested = await regulations.ingestCorpusSource({ code: codeOf(n) });
  if (!ingested.ok) throw new Error(ingested.error);
  const approved = await regulations.approveCorpusVersion({
    versionId: ingested.value.versionId,
    effectiveFrom: '2026-12-01',
    approvedBy: 'Operador',
    note: 'Carga de prueba',
  });
  if (!approved.ok) throw new Error(approved.error);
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
  const registered = await regulations.registerEntityDocument({
    entityId,
    code: entityDocumentCode,
    title: 'Procedimiento de auditorías internas',
    kind: 'procedure',
    officialVersion: '01',
    effectiveFrom: '2026-12-01',
    registeredBy: 'Operador',
    note: 'Carga de prueba',
    sourceFile: `${entityDocumentCode}.pdf`,
    bytes: pdf,
  });
  if (!registered.ok) throw new Error(registered.error);
}

let planted: Promise<void> | undefined;
const plantOnce = () => {
  planted ??= (async () => {
    await plantNorm(chosen);
    await plantNorm(notChosen);
    await plantEntityDocument();
  })();
  return planted;
};

describeAuditRegulationsContract('regulations through the composition root (CA9)', async () => {
  await plantOnce();
  return {
    regulations: auditRegulationsOf(regulations),
    fixture: {
      asOf: '2026-12-12',
      entityId,
      otherEntityId: newEntityId(),
      chosen: { code: codeOf(chosen), title: titleOf(chosen) },
      notChosen: { code: codeOf(notChosen), title: titleOf(notChosen) },
      entityDocumentCode,
      query: 'funciones de la oficina de control interno',
      referenceToNotChosen: `artículo 1 de la ${titleOf(notChosen)}`,
    },
  };
});
