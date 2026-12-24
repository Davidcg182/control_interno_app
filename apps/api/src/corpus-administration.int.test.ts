import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { ok } from '@app/kernel/result';
import type { FetchedSource, SourceFetcher } from '@app/regulations/application';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { composeRegulationSearch } from './composition-root.ts';
import { corpusPlanter, wordEmbedder } from './testing/plant-corpus.ts';

const { db, close } = runtimeDatabase();

afterAll(close);

// Codes unique to this file: the integration database is shared by every test file.
const newLaw = (() => {
  let next = 100;
  return () => {
    const number = String(next++);
    return {
      code: `LEY-${number}-1994`,
      title: `Ley ${number} de 1994`,
      kind: 'law',
      url: `https://cancilleria.gov.co/ley_${number}_1994.htm`,
    } as const;
  };
})();

const pageOf = (...articles: string[]): FetchedSource => ({
  bytes: Uint8Array.from(
    `<html><body><!--Inicio documento-->
${articles
  .map((text, i) => {
    const number = String(i + 1);
    return `<p><a class="bookmarkaj" name="${number}">ART&Iacute;CULO ${number}o. FUNCIONES.</A> ${text}</p>`;
  })
  .join('\n')}
<!--Fin documento--></body></html>`,
    (c) => c.charCodeAt(0),
  ),
  contentType: 'text/html',
});

async function setup(fetch: SourceFetcher['fetch']) {
  return corpusPlanter({
    db,
    objectStorage: testObjectStorage(),
    embedder: wordEmbedder,
    fetcher: { isAllowed: () => true, fetch },
  });
}

const search = composeRegulationSearch(db, wordEmbedder);
async function answerOf(query: string, code: string, asOf: string) {
  const found = await search.searchCorpus({ query, documentCodes: [code], asOf });
  if (!found.ok) throw new Error(found.error);
  return found.value.outcome === 'source' ? 'source' : found.value.reason.code;
}

describe('corpus administration through the composition root', () => {
  it('loads, dismisses, loads the same text again, approves, compares and retires', async () => {
    let text = 'Evaluar el sistema de control interno.';
    const corpus = await setup(() => Promise.resolve(ok(pageOf(text))));
    const { administration, actor } = corpus;
    const law = newLaw();
    await corpus.add(law);

    const misread = await corpus.load(law.code);
    expect(await corpus.load(law.code)).toEqual({
      status: 'unchanged',
      versionId: misread.versionId,
    });
    expect(
      await administration.dismissCorpusVersion({
        actor,
        versionId: misread.versionId,
        note: 'Mal leída',
      }),
    ).toMatchObject({ ok: true });
    const first = await corpus.load(law.code);
    expect(first.status).toBe('created');
    expect(first.versionId).not.toBe(misread.versionId);
    await corpus.approve(first.versionId, '2026-12-01');

    text = 'Evaluar y mejorar el sistema de control interno.';
    const second = await corpus.load(law.code);
    expect(
      await administration.compareCorpusVersion({ actor, versionId: second.versionId }),
    ).toMatchObject({
      ok: true,
      value: {
        base: { versionId: first.versionId },
        units: [{ unit: { kind: 'article', article: '1' }, change: 'changed' }],
      },
    });
    expect(
      await administration.retireCorpusSource({
        actor,
        retirementId: newId(),
        code: law.code,
        retiredFrom: '2026-12-02',
        note: 'Derogada',
      }),
    ).toMatchObject({ ok: true });
    expect(await corpus.sourceOf(law.code)).toMatchObject({
      state: { status: 'retired', retiredFrom: '2026-12-02' },
      candidates: [{ versionId: second.versionId }],
    });
    expect(corpus.ingestionErrors).toEqual([]);
  });

  it('reactivates a retired norm without loading it, and searches it on each date (CA13)', async () => {
    let downloads = 0;
    const corpus = await setup(() => {
      downloads += 1;
      return Promise.resolve(ok(pageOf('Evaluar el sistema.')));
    });
    const { administration, actor } = corpus;
    const law = newLaw();
    await corpus.add(law);
    await corpus.approve((await corpus.load(law.code)).versionId, '2026-12-01');
    await administration.retireCorpusSource({
      actor,
      retirementId: newId(),
      code: law.code,
      retiredFrom: '2026-12-05',
      note: 'Derogada',
    });

    expect(
      await administration.reactivateCorpusSource({
        actor,
        reactivationId: newId(),
        code: law.code,
        effectiveFrom: '2026-12-10',
        note: 'Se retiró por error',
      }),
    ).toMatchObject({ ok: true });

    const query = `Artículo 1 de la ${law.title}`;
    expect(await answerOf(query, law.code, '2026-12-04')).toBe('source');
    expect(await answerOf(query, law.code, '2026-12-09')).toBe('retired');
    expect(await answerOf(query, law.code, '2026-12-10')).toBe('source');
    expect(downloads).toBe(1);
  });

  it('changes the articles: the added one is searched only once approved (CA8, CA9)', async () => {
    const corpus = await setup(() =>
      Promise.resolve(ok(pageOf('Evaluar el sistema.', 'Nombrar al jefe.'))),
    );
    const law = newLaw();
    await corpus.add({ ...law, articlePrefixes: ['1'] });
    await corpus.approve((await corpus.load(law.code)).versionId, '2026-12-01');

    const wider = await corpus.load(law.code, undefined, ['1', '2']);
    const query = `Artículo 2 de la ${law.title}`;
    expect(await answerOf(query, law.code, '2026-12-10')).toBe('missing_article');
    await corpus.approve(wider.versionId, '2026-12-05');

    expect(await answerOf(query, law.code, '2026-12-04')).toBe('missing_article');
    expect(await answerOf(query, law.code, '2026-12-10')).toBe('source');
    await expect(corpus.load(law.code, undefined, ['1', '7'])).rejects.toThrow(
      'no_articles_in_scope',
    );
    expect((await corpus.sourceOf(law.code)).lastIngestion?.missingArticles).toEqual(['7']);
  });

  it('closes as interrupted what was loading when the API stops, and lets it be repeated (V4)', async () => {
    let publish: (page: FetchedSource) => void = () => undefined;
    const published = new Promise<FetchedSource>((resolve) => {
      publish = resolve;
    });
    const corpus = await setup(async () => ok(await published));
    const law = newLaw();
    await corpus.add(law);
    const request = () =>
      corpus.administration.requestIngestion({
        actor: corpus.actor,
        ingestionId: newId(),
        code: law.code,
      });
    await request();
    expect(await request()).toEqual({ ok: false, error: 'ingestion_in_progress' });

    await corpus.administration.interruptIngestions();

    expect(await corpus.finished(law.code)).toMatchObject({
      status: 'failed',
      failure: 'interrupted',
    });
    expect((await request()).ok).toBe(true);
    publish(pageOf('Funciones.'));
    expect((await corpus.finished(law.code)).versionId).toBeDefined();
    expect((await corpus.sourceOf(law.code)).candidates).toHaveLength(1);
  });
});
