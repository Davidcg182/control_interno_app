import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { makePdf, text } from '@app/documents/testing/pdf';
import { ok } from '@app/kernel/result';
import type { EmbeddingModel, SourceFetcher } from '@app/regulations/application';
import { wordVector } from '@app/regulations/application/testing';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, describe, expect, it } from 'vitest';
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
  fetch: () => Promise.resolve(ok({ bytes: served, contentType: 'text/html' })),
};
// Bag of words padded to the 768 dimensions of the real column.
const padded = (text: string) => [...wordVector(text), ...new Array<number>(768 - 64).fill(0)];
const embedder: EmbeddingModel = {
  model: 'fake-words',
  dimensions: 768,
  embedDocuments: (inputs) =>
    Promise.resolve(ok(inputs.map((i) => padded(`${i.title} ${i.text}`)))),
  embedQuery: (text) => Promise.resolve(ok(padded(text))),
};

const run = async (...argv: string[]) => {
  const outcome = await runRegulations(argv, {
    db,
    objectStorage,
    embedder,
    fetcher,
    today: () => '2026-12-09',
  });
  expect(outcome.lines.join('\n')).not.toContain(apiKey);
  return outcome;
};

const addSource = () =>
  run(
    'source:add',
    '--code',
    law,
    '--title',
    `Ley ${lawNumber} de 1993`,
    '--kind',
    'law',
    '--url',
    url,
  );

describe('pnpm regulations', () => {
  it('adds a source, ingests it, lists the candidate, approves it and searches it', async () => {
    expect(await addSource()).toMatchObject({
      exitCode: 0,
      lines: [expect.stringMatching(new RegExp(`^Added ${law}: `))],
    });
    expect((await addSource()).lines).toEqual([
      expect.stringMatching(new RegExp(`^${law} already exists: `)),
    ]);

    const ingested = await run('ingest', '--code', law);
    expect(ingested.exitCode).toBe(0);
    expect(ingested.lines[0]).toMatch(
      new RegExp(`^${law}: new candidate version (\\S+), 2 articles, 5 chunks \\(4 indexable\\)$`),
    );
    const versionId = /version (\S+),/.exec(ingested.lines[0] ?? '')?.[1] ?? '';
    expect(await run('ingest', '--code', law)).toEqual({
      exitCode: 0,
      lines: [`${law}: unchanged (${versionId})`],
    });

    const candidates = await run('candidates');
    expect(candidates.lines.some((l) => l.startsWith(`${versionId} ${law}`))).toBe(true);

    expect(
      await run(
        'approve',
        '--version',
        versionId,
        '--effective-from',
        '2026-12-09',
        '--by',
        'Operador',
        '--note',
        'Carga inicial',
      ),
    ).toEqual({
      exitCode: 0,
      lines: [`Approved ${versionId} (${law}), effective from 2026-12-09`],
    });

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

  it('rejects a rule with exit code 1 and bad arguments with exit code 2', async () => {
    expect(await run('ingest', '--code', 'LEY-1-1900')).toEqual({
      exitCode: 1,
      lines: ['Rejected: source_not_found'],
    });
    expect(
      (
        await run(
          'approve',
          '--version',
          'no-existe',
          '--effective-from',
          '2026-12-09',
          '--by',
          'x',
          '--note',
          'y',
        )
      ).exitCode,
    ).toBe(1);
    expect((await run('ingest')).exitCode).toBe(2);
    expect((await run('ingest', '--unknown', 'x')).exitCode).toBe(2);
    expect((await run('teleport')).exitCode).toBe(2);
  });

  it('reports a source that failed to download in watch, with exit code 1', async () => {
    await addSource();
    served = latin1('<html><body>sin marcas</body></html>');

    const watched = await run('watch');

    expect(watched.exitCode).toBe(1);
    expect(watched.lines).toContain(`${law}: failed (parse_failed: markers_not_found)`);
    served = page(article12);
  });

  describe('a national guide loaded from its PDF (CA8)', () => {
    const guide = `GUIA-CLI-${String(100 + (process.pid % 99))}`;
    const guideUrl = 'https://www.funcionpublica.gov.co/eva_/publicaciones';

    const guidePdf = (closing = 'Anexos') =>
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
        { lines: [text(51, 107, closing, { size: 28 })] },
      ]);
    const writeGuide = async (bytes: Uint8Array) => {
      const file = join(await mkdtemp(join(tmpdir(), 'guide-')), 'Guia_V5.pdf');
      await writeFile(file, bytes);
      return file;
    };
    const ingestFile = (file: string, code = guide) =>
      run('ingest', '--code', code, '--file', file, '--version', '5');

    it('adds a guide, ingests its file once, approves it, searches a numeral and watches it by hand', async () => {
      expect(
        await run(
          'source:add',
          '--code',
          guide,
          '--title',
          'Guía de prueba',
          '--kind',
          'guide',
          '--url',
          guideUrl,
        ),
      ).toMatchObject({
        exitCode: 0,
        lines: [expect.stringMatching(new RegExp(`^Added ${guide}: `))],
      });
      expect(await run('watch')).toEqual(
        expect.objectContaining({
          lines: expect.arrayContaining([
            `${guide}: manual_review, check ${guideUrl} (nothing loaded)`,
          ]) as unknown,
        }),
      );

      const file = await writeGuide(await guidePdf());
      const ingested = await ingestFile(file);
      expect(ingested.exitCode).toBe(0);
      expect(ingested.lines[0]).toMatch(
        new RegExp(
          `^${guide}: new candidate version (\\S+) \\(v5, Guia_V5\\.pdf\\), 4 pages, 4 chunks \\(2 indexable\\)$`,
        ),
      );
      const versionId = /version (\S+) /.exec(ingested.lines[0] ?? '')?.[1] ?? '';
      expect(await ingestFile(await writeGuide(await guidePdf()))).toEqual({
        exitCode: 0,
        lines: [`${guide}: unchanged (${versionId})`],
      });
      expect((await run('candidates')).lines).toContainEqual(
        expect.stringMatching(
          new RegExp(
            `^${versionId} ${guide} retrieved \\S+, v5 from Guia_V5\\.pdf, 4 pages: 4 chunks \\(2 indexable\\), sha256 `,
          ),
        ),
      );
      const watched = await run('watch');
      expect(watched.lines).toContain(
        `${guide}: manual_review, check ${guideUrl} (loaded ${versionId}, v5)`,
      );

      await run(
        'approve',
        '--version',
        versionId,
        '--effective-from',
        '2026-12-01',
        '--by',
        'Operador',
        '--note',
        'Versión 5',
      );
      const search = await run('search', '--query', 'numeral 1.1 de la Guía', '--codes', guide);
      expect(search.lines[1]).toMatch(
        /^1\. Guía de prueba v5, Capítulo 1\. Dominio I - Propósito › 1\.1\. Mandato y estatuto de auditoría interna, p\. 3 \(reference, similarity [0-9.]+\)$/,
      );
    });

    it('rejects a file for a law, a download for a guide and a file without version', async () => {
      await addSource();
      await run(
        'source:add',
        '--code',
        guide,
        '--title',
        'Guía de prueba',
        '--kind',
        'guide',
        '--url',
        guideUrl,
      );
      const file = await writeGuide(await guidePdf());

      expect(await ingestFile(file, law)).toEqual({
        exitCode: 1,
        lines: ['Rejected: source_needs_url'],
      });
      expect(await run('ingest', '--code', guide)).toEqual({
        exitCode: 1,
        lines: ['Rejected: source_needs_file'],
      });
      expect((await run('ingest', '--code', guide, '--file', file)).exitCode).toBe(2);
    });
  });

  describe('entity documents and retirements', () => {
    const entity = newEntityId();
    const document = `PR-EM-${String(200 + (process.pid % 99))}`;

    const writePdf = async (bytes: Uint8Array, name = `${document}.pdf`) => {
      const file = join(await mkdtemp(join(tmpdir(), 'entity-document-')), name);
      await writeFile(file, bytes);
      return file;
    };
    const procedure = () =>
      makePdf([
        {
          lines: [
            text(60, 60, '1. OBJETIVO', { bold: true }),
            text(60, 80, 'Establecer cómo se planean las auditorías internas de gestión.'),
            text(60, 110, '2. ALCANCE', { bold: true }),
            text(60, 130, 'Aplica a todos los procesos de la entidad.'),
            text(60, 160, '5. CONTENIDO', { bold: true }),
            {
              x: 60,
              top: 180,
              runs: [
                { text: '1. Planear la auditoría:', bold: true },
                { text: 'definir el plan y el equipo auditor.' },
              ],
            },
          ],
        },
      ]);
    const register = (file: string, ...extra: string[]) =>
      run(
        'document:register',
        '--entity',
        entity,
        '--code',
        document,
        '--title',
        'Procedimiento de auditorías internas',
        '--kind',
        'procedure',
        '--version',
        '09',
        '--effective-from',
        '2024-09-09',
        '--by',
        'Operador',
        '--note',
        'Carga inicial',
        '--file',
        file,
        ...extra,
      );

    it('registers an entity document from a PDF, once, and finds it with --entity', async () => {
      const file = await writePdf(await procedure());

      const registered = await register(file);
      expect(registered.exitCode).toBe(0);
      expect(registered.lines[0]).toMatch(
        new RegExp(
          `^Registered ${document} v09 for ${entity}: version (\\S+), 1 pages, 4 chunks \\(4 indexable\\)$`,
        ),
      );
      const versionId = /version (\S+),/.exec(registered.lines[0] ?? '')?.[1] ?? '';
      expect(await register(file)).toEqual({
        exitCode: 0,
        lines: [`${document}: unchanged (${versionId})`],
      });

      const found = await run(
        'search',
        '--query',
        `actividad «Planear la auditoría» del ${document}`,
        '--entity',
        entity,
      );
      expect(found.exitCode).toBe(0);
      expect(found.lines[1]).toMatch(
        new RegExp(
          `^1\\. ${document} v09, 5\\. CONTENIDO › Actividad 1 «Planear la auditoría», p\\. 1 \\(reference, similarity [0-9.]+\\)$`,
        ),
      );
      const elsewhere = await run(
        'search',
        '--query',
        `actividad «Planear la auditoría» del ${document}`,
        '--entity',
        newEntityId(),
      );
      expect(elsewhere.lines[1]).toMatch(/^No source: /);
    });

    it('rejects a file that is not a PDF with exit code 1 and bad arguments with exit code 2', async () => {
      expect(await register(await writePdf(new TextEncoder().encode('<html>')))).toEqual({
        exitCode: 1,
        lines: ['Rejected: read_failed: not_a_pdf'],
      });
      expect((await run('document:register', '--code', document)).exitCode).toBe(2);
      expect((await run('search', '--query', 'x', '--entity', 'no-uuid')).exitCode).toBe(1);
    });

    it('retires an entity document and a national norm from a date on (CA6)', async () => {
      await register(await writePdf(await procedure()));
      await addSource();

      const retire = (...argv: string[]) =>
        run(...argv, '--retired-from', '2027-01-01', '--by', 'Operador', '--note', 'Reemplazado');
      expect(await retire('document:retire', '--entity', entity, '--code', document)).toEqual({
        exitCode: 0,
        lines: [`Retired ${document} of ${entity} from 2027-01-01`],
      });
      expect(await retire('document:retire', '--entity', entity, '--code', document)).toEqual({
        exitCode: 0,
        lines: [`${document} of ${entity} already retired from 2027-01-01`],
      });
      expect(await retire('source:retire', '--code', law)).toEqual({
        exitCode: 0,
        lines: [`Retired ${law} from 2027-01-01`],
      });
      expect((await retire('source:retire', '--code', 'LEY-1-1900')).lines).toEqual([
        'Rejected: source_not_found',
      ]);

      const after = await run(
        'search',
        '--query',
        `actividad «Planear la auditoría» del ${document}`,
        '--entity',
        entity,
        '--as-of',
        '2027-01-02',
      );
      expect(after.lines[1]).toBe(`No source: ${document} está retirada desde el 2027-01-01`);
    });
  });
});
