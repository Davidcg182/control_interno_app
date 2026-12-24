import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { makePdf, text } from '@app/documents/testing/pdf';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { SourceFetcher } from '@app/regulations/application';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corpusPlanter, wordEmbedder } from '../src/testing/plant-corpus.ts';
import { documentPlanter } from '../src/testing/plant-documents.ts';
import { runRegulations } from './regulations.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const objectStorage = testObjectStorage();
const apiKey = 'gemini-key-that-must-not-appear';

afterAll(async () => {
  await close();
  await owner.end();
});

// Codes unique to this file: the integration database is shared by every test file.
const law = `LEY-${String(900 + (process.pid % 99))}-1993`;
const lawNumber = law.split('-')[1] ?? '';
const url = `https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_${lawNumber}.htm`;

const latin1 = (html: string) => Uint8Array.from(html, (c) => c.charCodeAt(0));
const page = (articles: string) =>
  latin1(`<html><body><!--Inicio documento-->
<p class="centrado">LEY ${lawNumber} DE 1993</p>
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o. DEFINICI&Oacute;N.</A> Se entiende por control interno el sistema integrado por el esquema de organizaci&oacute;n.</p>
${articles}
<!--Fin documento--></body></html>`);
const article12 = `<p><a class="bookmarkaj" name="12">ART&Iacute;CULO 12. FUNCIONES DE LOS AUDITORES.</A> Ser&aacute;n funciones del auditor interno:</p>
<p>a) Planear, dirigir y organizar la verificaci&oacute;n y evaluaci&oacute;n del sistema de control interno;</p>
<p>e) Velar por el cumplimiento de las leyes, normas, pol&iacute;ticas y procedimientos;</p>`;

let served = page(article12);
const fetcher: SourceFetcher = {
  isAllowed: (u) =>
    ['https://cancilleria.gov.co/', 'https://www.funcionpublica.gov.co/'].some((host) =>
      u.startsWith(host),
    ),
  // watch reads every source of the shared database: only this file's has a page.
  fetch: (u) =>
    Promise.resolve(
      u === url ? ok({ bytes: served, contentType: 'text/html' }) : err('http_status'),
    ),
};
const run = async (...argv: string[]) => {
  const outcome = await runRegulations(argv, {
    db,
    objectStorage,
    embedder: wordEmbedder,
    fetcher,
    today: () => '2026-12-09',
  });
  expect(outcome.lines.join('\n')).not.toContain(apiKey);
  return outcome;
};

let corpus: Awaited<ReturnType<typeof corpusPlanter>>;

beforeAll(async () => {
  corpus = await corpusPlanter({ db, objectStorage, embedder: wordEmbedder, fetcher });
  await corpus.add({ code: law, title: `Ley ${lawNumber} de 1993`, kind: 'law', url });
  await corpus.approve((await corpus.load(law)).versionId, '2026-12-09');
});

describe('pnpm regulations', () => {
  it('searches an approved norm by reference, and says when it has no source', async () => {
    const search = await run(
      'search',
      '--query',
      `literal e) del artículo 12 de la Ley ${lawNumber} de 1993`,
      '--codes',
      law,
    );
    expect(search.exitCode).toBe(0);
    expect(search.lines[0]).toBe('Profile regulations-gemini2-768-f0-14, as of 2026-12-09');
    expect(search.lines[1]).toMatch(
      new RegExp(
        `^1\\. Ley ${lawNumber} de 1993, art\\. 12, lit\\. e\\) \\(reference, similarity [0-9.]+\\)$`,
      ),
    );

    const missing = await run(
      'search',
      '--query',
      `artículo 99 de la Ley ${lawNumber} de 1993`,
      '--codes',
      law,
    );
    expect(missing).toEqual({
      exitCode: 0,
      lines: [
        'Profile regulations-gemini2-768-f0-14, as of 2026-12-09',
        expect.stringMatching(/^No source: /),
      ],
    });
  });

  it('answers bad arguments and the commands that moved to the screen with exit code 2', async () => {
    expect((await run('search')).exitCode).toBe(2);
    expect((await run('watch', '--unknown', 'x')).exitCode).toBe(2);
    for (const moved of ['ingest', 'source:retire', 'document:register', 'document:retire']) {
      expect((await run(moved)).lines[0]).toMatch(/^Unknown command/);
    }
  });

  it('reports a source that failed to download in watch, with exit code 1', async () => {
    served = latin1('<html><body>sin marcas</body></html>');

    const watched = await run('watch');

    expect(watched.exitCode).toBe(1);
    expect(watched.lines).toContain(`${law}: failed (parse_failed: markers_not_found)`);
    served = page(article12);
  });

  describe('a national guide loaded from its PDF', () => {
    const guide = `GUIA-CLI-${String(100 + (process.pid % 99))}`;
    const guideUrl = 'https://www.funcionpublica.gov.co/eva_/publicaciones';

    const guidePdf = () =>
      makePdf([
        { lines: [text(51, 100, 'Guía de prueba para la auditoría interna', { size: 28 })] },
        {
          lines: [
            text(51, 107, 'Introducción', { size: 28 }),
            text(51, 200, 'La auditoría interna agrega valor a la entidad.'),
          ],
        },
        {
          lines: [
            text(51, 107, 'Capítulo 1. Dominio I - Propósito', { size: 28 }),
            text(51, 200, '1.1. Mandato y estatuto de auditoría interna', { size: 14 }),
            text(
              51,
              250,
              'El estatuto de auditoría define el propósito, la autoridad y la responsabilidad.',
            ),
          ],
        },
        { lines: [text(51, 107, 'Anexos', { size: 28 })] },
      ]);

    it('searches a numeral of an approved guide, and watches it by hand', async () => {
      await corpus.add({ code: guide, title: 'Guía de prueba', kind: 'guide', url: guideUrl });
      expect((await run('watch')).lines).toContain(
        `${guide}: manual_review, check ${guideUrl} (nothing loaded)`,
      );

      const { versionId } = await corpus.load(guide, {
        officialVersion: '5',
        sourceFile: 'Guia_V5.pdf',
        bytes: await guidePdf(),
      });
      expect((await run('watch')).lines).toContain(
        `${guide}: manual_review, check ${guideUrl} (loaded ${versionId}, v5)`,
      );

      await corpus.approve(versionId, '2026-12-01');
      const search = await run('search', '--query', 'numeral 1.1 de la Guía', '--codes', guide);
      expect(search.lines[1]).toMatch(
        /^1\. Guía de prueba v5, Capítulo 1\. Dominio I - Propósito › 1\.1\. Mandato y estatuto de auditoría interna, p\. 3 \(reference, similarity [0-9.]+\)$/,
      );
    });
  });

  it('searches a document of an entity until it is retired, and again once annulled', async () => {
    const code = `PR-EM-${String(200 + (process.pid % 99))}`;
    const { actor, entityId, documents, register } = await documentPlanter({
      db,
      objectStorage,
      embedder: wordEmbedder,
    });
    const bytes = await makePdf([
      {
        lines: [
          text(60, 60, '1. OBJETIVO', { bold: true }),
          text(60, 80, 'Establecer cómo se planean las auditorías internas de gestión.'),
          text(60, 110, '5. CONTENIDO', { bold: true }),
          {
            x: 60,
            top: 130,
            runs: [
              { text: '1. Planear la auditoría:', bold: true },
              { text: 'definir el plan y el equipo auditor.' },
            ],
          },
        ],
      },
    ]);
    const search = async (entity: string) => {
      const query = `actividad «Planear la auditoría» del ${code}`;
      return (await run('search', '--query', query, '--entity', entity)).lines[1];
    };
    const { sectionCount, pageCount } = await register({
      code,
      title: 'Procedimiento de auditorías internas',
      kind: 'procedure',
      officialVersion: '09',
      effectiveFrom: '2024-09-09',
      bytes,
    });
    const cited = new RegExp(
      `^1\\. ${code} v09, 5\\. CONTENIDO › Actividad 1 «Planear la auditoría», p\\. 1 \\(reference, similarity [0-9.]+\\)$`,
    );

    expect({ sectionCount, pageCount }).toEqual({ sectionCount: 3, pageCount: 1 });
    expect(await search(entityId)).toMatch(cited);
    expect(await search(newEntityId())).toMatch(/^No source: /);
    expect((await run('search', '--query', 'x', '--entity', 'no-uuid')).exitCode).toBe(1);

    const retirementId = newId();
    await documents.retireEntityDocument({
      actor,
      retirementId,
      code,
      retiredFrom: '2026-01-01',
      note: 'Reemplazado',
    });
    expect(await search(entityId)).toBe(`No source: ${code} está retirada desde el 2026-01-01`);

    await documents.annulEntityDocumentEvent({
      actor,
      event: { type: 'retirement', id: retirementId },
      note: 'Fecha equivocada',
    });
    expect(await search(entityId)).toMatch(cited);
    const { rows } = await owner.query<{ action: string }>(
      `select action from activity_log_entries
        where entity_id = $1 and action like 'regulations:document:%' and recorded_by = $2
        order by occurred_at`,
      [entityId, actor.userId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'regulations:document:registered',
      'regulations:document:retired',
      'regulations:document:annulled',
    ]);
  });
});
