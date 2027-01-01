import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlanAdvisor } from '@app/audits/application/testing';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { ok } from '@app/kernel/result';
import type { SourceFetcher } from '@app/regulations/application';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corpusPlanter, wordEmbedder } from '../src/testing/plant-corpus.ts';
import { runEvaluate } from './evaluate.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const objectStorage = testObjectStorage();

afterAll(async () => {
  await close();
  await owner.end();
});

// A fixed code unique to this file: the database is shared by every test file but fresh per run,
// and the fake bag-of-words embedder makes the ranking depend on the law number.
const law = 'LEY-801-1993';
const lawNumber = law.split('-')[1] ?? '';
const url = `https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_${lawNumber}.htm`;

const latin1 = (html: string) => Uint8Array.from(html, (c) => c.charCodeAt(0));
const page = latin1(`<html><body><!--Inicio documento-->
<p class="centrado">LEY ${lawNumber} DE 1993</p>
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o. DEFINICI&Oacute;N.</A> Se entiende por control interno el sistema integrado por el esquema de organizaci&oacute;n.</p>
<p><a class="bookmarkaj" name="12">ART&Iacute;CULO 12. FUNCIONES DE LOS AUDITORES.</A> Ser&aacute;n funciones del auditor interno:</p>
<p>a) Planear, dirigir y organizar la verificaci&oacute;n y evaluaci&oacute;n del sistema de control interno;</p>
<p>e) Velar por el cumplimiento de las leyes, normas, pol&iacute;ticas y procedimientos;</p>
<!--Fin documento--></body></html>`);

const fetcher: SourceFetcher = {
  isAllowed: (u) => u.startsWith('https://cancilleria.gov.co/'),
  fetch: () => Promise.resolve(ok({ bytes: page, contentType: 'text/html' })),
};
const corpus = { db, objectStorage, embedder: wordEmbedder, fetcher };
const today = () => '2026-12-09';

beforeAll(async () => {
  const planter = await corpusPlanter(corpus);
  await planter.add({ code: law, title: `Ley ${lawNumber} de 1993`, kind: 'law', url });
  await planter.approve((await planter.load(law)).versionId, '2026-12-09');
});

const tempDir = (prefix: string) => mkdtemp(join(tmpdir(), prefix));

async function writeQueries(dir: string) {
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
  return file;
}

describe('pnpm evaluation:retrieval', () => {
  it('calibrates the threshold on a query file, checks CA10 and writes the report', async () => {
    const dir = await tempDir('corpus-queries-');
    const file = await writeQueries(dir);
    const out = join(dir, 'report.json');

    const calibrated = await runEvaluate(
      ['retrieval', '--queries', file, '--codes', law, '--out', out],
      { corpus, today },
    );

    expect(calibrated.lines).toEqual(
      expect.arrayContaining([
        'Queries: 6 (3 for validation), as of 2026-12-09',
        expect.stringMatching(/^Calibrated threshold \(keep-answered\): 0\.\d{3}$/),
        'Exact, first place: 1/1 (100%)',
        'Semantic, recall@5: 1/1 (100%)',
        'No answer, rejected: 1/1 (100%)',
        'CA10 met',
      ]),
    );
    expect(calibrated.exitCode).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({
      suite: 'retrieval',
      status: 'measured',
      passed: true,
      queryCount: 6,
    });
  });

  it('searches the documents of an entity too with --entity, and says so in the report', async () => {
    const dir = await tempDir('corpus-queries-');
    const file = await writeQueries(dir);
    const out = join(dir, 'report.json');
    const entity = newEntityId();

    const measured = await runEvaluate(
      ['retrieval', '--queries', file, '--codes', law, '--entity', entity, '--out', out],
      { corpus, today },
    );

    expect(measured.lines).toContain(
      `Queries: 6 (3 for validation), as of 2026-12-09, with the documents of entity ${entity}`,
    );
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({ entityId: entity });
    expect(
      await runEvaluate(['retrieval', '--queries', file, '--entity', 'x'], { corpus, today }),
    ).toMatchObject({
      exitCode: 2,
      lines: expect.arrayContaining(['Invalid --entity: expected a UUID']) as unknown,
    });
  });

  it('exits with 2 on an invalid query file or unknown arguments', async () => {
    const file = join(await tempDir('corpus-queries-'), 'queries.json');
    await writeFile(file, JSON.stringify([{ id: 'E1' }]));

    const invalid = await runEvaluate(['retrieval', '--queries', file], { corpus, today });

    expect(invalid.exitCode).toBe(2);
    expect(invalid.lines[0]).toBe('Invalid query file:');
    expect((await runEvaluate(['retrieval', '--replay', 'x'], { corpus, today })).exitCode).toBe(2);
    expect((await runEvaluate(['teleport'], {})).exitCode).toBe(2);
    await expect(runEvaluate(['retrieval'], {})).rejects.toThrow(/corpus dependencies/);
  });
});

const chunk = (chunkId: string, kind: string, text: string) => ({
  chunkId,
  kind,
  source: `Fuente ${chunkId}`,
  text,
});

const evalCase = (id: string) => ({
  id,
  kind: 'case',
  title: 'Informe radicado tarde',
  auditDate: '2026-05-20',
  audit: {
    entity: 'Entidad ficticia',
    process: 'Gestión del Talento Humano',
    objective: 'Verificar los informes de comisión',
    scope: 'Febrero a abril de 2026',
    criteria: 'Decreto 1083 de 2015',
  },
  notes: null,
  selectedRegulations: ['DEC-1083-2015'],
  chunks: [
    chunk(`F-${id}-e`, 'evidence', 'C-023 radicado el 2026-03-26, fin de la comisión 2026-03-13'),
    chunk(`F-${id}-l`, 'regulation', 'dentro de los tres (3) días siguientes a la finalización'),
  ],
  expected: {
    outcome: 'finding',
    findingTypes: ['nonconformity'],
    mustCite: { condition: [[`F-${id}-e`]], criterion: [[`F-${id}-l`]] },
    forbiddenChunkIds: [],
    keyFacts: [{ fact: 'La C-023 se radicó tarde', anyOf: ['C-023[^.]*tarde'] }],
    forbiddenClaims: [],
  },
  traps: [],
});

describe('pnpm evaluation:findings', () => {
  it('replays saved outputs without the database and reports a case with no output', async () => {
    const cases = await tempDir('eval-cases-');
    const replay = await tempDir('eval-replay-');
    const out = join(await tempDir('eval-out-'), 'nested', 'report.json');
    await writeFile(join(cases, 'c1-late.json'), JSON.stringify(evalCase('c1-late')));
    await writeFile(join(cases, 'c2-missing.json'), JSON.stringify(evalCase('c2-missing')));
    await writeFile(
      join(replay, 'c1-late.json'),
      JSON.stringify({
        outcome: 'finding',
        title: 'Informe de comisión radicado tarde',
        findingType: 'nonconformity',
        condition: {
          text: 'El informe de la C-023 se radicó tarde.',
          citations: [{ chunkId: 'F-c1-late-e', quote: 'C-023 radicado el 2026-03-26' }],
        },
        criterion: {
          text: 'El decreto fija tres días.',
          citations: [{ chunkId: 'F-c1-late-l', quote: 'tres (3) días' }],
        },
      }),
    );

    const outcome = await runEvaluate(
      ['findings', '--replay', replay, '--cases', cases, '--out', out],
      {},
    );

    expect(outcome.exitCode).toBe(0);
    expect(outcome.lines).toEqual(
      expect.arrayContaining([
        `Findings suite, drafter replay:${replay}: 2 cases`,
        'c1-late (case): outcome ok, classification ok, citations ok, key facts 1/1',
        'c2-missing (case): no output',
      ]),
    );
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({
      suite: 'findings',
      cases: [
        { caseId: 'c1-late', status: 'scored' },
        { caseId: 'c2-missing', status: 'no_output' },
      ],
    });
  });

  it('exits with 2 without --replay or with an invalid case file', async () => {
    const cases = await tempDir('eval-cases-');
    await mkdir(join(cases, 'empty'));
    await writeFile(
      join(cases, 'c1-late.json'),
      JSON.stringify({ ...evalCase('c1-late'), kind: 'x' }),
    );

    expect((await runEvaluate(['findings', '--cases', cases], {})).exitCode).toBe(2);
    const invalid = await runEvaluate(
      ['findings', '--replay', join(cases, 'empty'), '--cases', cases],
      {},
    );
    expect(invalid.exitCode).toBe(2);
    expect(invalid.lines).toEqual([
      'Invalid case files:',
      expect.stringMatching(/^ {2}c1-late\.json: kind/),
    ]);
  });
});

describe('pnpm evaluation:plan', () => {
  it('asks nothing without --live, because each case spends the daily quota', async () => {
    const advisor = createFakePlanAdvisor();

    expect((await runEvaluate(['plan'], { advisor })).exitCode).toBe(2);
    expect(advisor.requests).toEqual([]);
  });

  it('repeats only the cases named', async () => {
    const advisor = createFakePlanAdvisor();
    const named = (cases: string) => runEvaluate(['plan', '--live', '--cases', cases], { advisor });

    expect((await named('control-interno,otro')).exitCode).toBe(2);
    expect(advisor.requests).toEqual([]);
    await named('control-interno');
    expect(advisor.requests.map((r) => r.title)).toEqual(['Sistema de control interno']);
  });

  it('asks once for each case, keeps the report and exits with 1 below the bar', async () => {
    const advisor = createFakePlanAdvisor();
    const out = join(await tempDir('evaluation-plan-'), 'report.json');

    const outcome = await runEvaluate(['plan', '--live', '--out', out], { advisor });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines.at(-1)).toBe('Bar NOT met');
    expect(advisor.requests).toHaveLength(4);
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({
      suite: 'plan-suggestions',
      cases: [{ status: 'scored' }, {}, {}, {}],
    });
  });
});
