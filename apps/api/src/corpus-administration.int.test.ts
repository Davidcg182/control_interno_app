import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { ok } from '@app/kernel/result';
import type { FetchedSource, SourceFetcher } from '@app/regulations/application';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, describe, expect, it } from 'vitest';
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

const pageOf = (text: string): FetchedSource => ({
  bytes: Uint8Array.from(
    `<html><body><!--Inicio documento-->
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o. FUNCIONES.</A> ${text}</p>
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
