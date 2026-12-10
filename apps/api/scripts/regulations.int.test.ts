import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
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
  isAllowed: (u) => u.startsWith('https://cancilleria.gov.co/'),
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
    expect(search.lines[0]).toBe('Profile corpus-gemini2-768-f0-10, as of 2026-12-09');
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
        'Profile corpus-gemini2-768-f0-10, as of 2026-12-09',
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

  it('calibrates the threshold on a query file and checks the quality bar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'corpus-queries-'));
    const queries = [
      [
        'E1',
        'exact',
        'calibration',
        `artículo 12 de la Ley ${lawNumber} de 1993`,
        [{ document: law, article: '12' }],
      ],
      [
        'E2',
        'exact',
        'validation',
        `Ley ${lawNumber} de 1993, artículo 1`,
        [{ document: law, article: '1' }],
      ],
      [
        'S1',
        'semantic',
        'calibration',
        'velar por el cumplimiento de las leyes normas políticas',
        [{ document: law, article: '12', literal: 'e' }],
      ],
      [
        'S2',
        'semantic',
        'validation',
        'planear dirigir organizar la verificación del control interno',
        [{ document: law, article: '12', literal: 'a' }],
      ],
      ['N1', 'no-answer', 'calibration', 'receta de arepas de queso', []],
      ['N2', 'no-answer', 'validation', 'horario del estadio municipal', []],
    ].map(([id, type, group, text, expected]) => ({
      id,
      type,
      group,
      text,
      expected,
      reason: 'prueba',
    }));
    const file = join(dir, 'queries.json');
    await writeFile(file, JSON.stringify(queries));

    const calibrated = await run('calibrate', '--queries', file, '--codes', law);

    expect(calibrated.lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Calibrated threshold \(keep-answered\): 0\.\d{3}$/),
        'Exact, first place: 1/1 (100%)',
        'Semantic, recall@5: 1/1 (100%)',
        'No answer, rejected: 1/1 (100%)',
        'CA10 met',
      ]),
    );
    expect(calibrated.exitCode).toBe(0);
    await writeFile(file, JSON.stringify([{ id: 'E1' }]));
    expect((await run('calibrate', '--queries', file)).exitCode).toBe(2);
  });
});
