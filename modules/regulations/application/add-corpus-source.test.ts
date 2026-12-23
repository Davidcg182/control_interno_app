import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { newId } from '@app/kernel/id';
import { createInMemoryRegulations, testGuide, testOperator } from './testing/index.ts';

const ley87 = {
  code: 'LEY-87-1993',
  title: 'Ley 87 de 1993',
  kind: 'law',
  url: 'https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_0087_1993.htm',
} as const;

const dec648 = {
  code: 'DEC-648-2017',
  title: 'Decreto 648 de 2017',
  kind: 'decree',
  url: 'https://cancilleria.gov.co/sites/default/files/Normograma/docs/decreto_0648_2017.htm',
  compilesInto: 'DEC-1083-2015',
} as const;

const dec1083 = {
  code: 'DEC-1083-2015',
  title: 'Decreto 1083 de 2015',
  kind: 'decree',
  url: 'https://cancilleria.gov.co/sites/default/files/Normograma/docs/decreto_1083_2015.htm',
  articlePrefixes: ['2.2.21.', '2.2.22.', '2.2.23.'],
} as const;

function setup() {
  const regulations = createInMemoryRegulations();
  return {
    regulations,
    add: (
      input: Omit<Parameters<typeof addCorpusSource>[1], 'actor' | 'sourceId'>,
      sourceId = newId(),
      actor = testOperator,
    ) =>
      addCorpusSource(regulations.deps, {
        actor,
        sourceId,
        ...input,
        correlationId: 'req-0123456789',
      }),
  };
}

describe('addCorpusSource', () => {
  it('registers a source with its scope', async () => {
    const { regulations, add } = setup();

    const result = await add(dec1083);

    if (!result.ok) throw new Error(result.error);
    expect(regulations.store.sources).toEqual([
      {
        id: result.value.sourceId,
        code: 'DEC-1083-2015',
        title: 'Decreto 1083 de 2015',
        kind: 'decree',
        url: dec1083.url,
        articlePrefixes: ['2.2.21.', '2.2.22.', '2.2.23.'],
      },
    ]);
  });

  it('refuses a code already registered, whatever the data, and changes nothing (CA3)', async () => {
    const { regulations, add } = setup();
    await add(ley87);

    expect(await add(ley87)).toEqual({ ok: false, error: 'source_already_registered' });
    expect(await add({ ...ley87, title: 'Ley 87' })).toEqual({
      ok: false,
      error: 'source_already_registered',
    });
    expect(regulations.store.sources.map((s) => s.title)).toEqual(['Ley 87 de 1993']);
    expect(regulations.store.activityEntries).toHaveLength(1);
  });

  it('records who added it once, and a retry with the same id completes what failed (CA10)', async () => {
    const { regulations, add } = setup();
    const sourceId = newId();
    regulations.activityLogFails();
    await expect(add(ley87, sourceId)).rejects.toThrow();

    expect(await add(ley87, sourceId)).toEqual({ ok: true, value: { sourceId } });
    expect(await add(ley87, sourceId)).toEqual({ ok: true, value: { sourceId } });

    expect(regulations.store.sources).toHaveLength(1);
    expect(regulations.store.activityEntries).toEqual([
      {
        id: sourceId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:source:added',
        subject: { type: 'corpus_source', id: sourceId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('answers the same refusal when another request registers the code first', async () => {
    const { regulations, add } = setup();
    const { corpus } = regulations.deps;
    const saveSource = corpus.saveSource.bind(corpus);
    corpus.saveSource = async (source) => {
      await saveSource({ ...source, id: newId() });
      return saveSource(source);
    };

    expect(await add(ley87)).toEqual({ ok: false, error: 'source_already_registered' });
    expect(regulations.store.activityEntries).toEqual([]);
  });

  it('refuses who has not the capability, storing nothing', async () => {
    const { regulations, add } = setup();

    expect(await add(ley87, newId(), { ...testOperator, capabilities: [] })).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(regulations.store.sources).toEqual([]);
  });

  it('registers a modifying decree once the decree it compiles into exists', async () => {
    const { add } = setup();

    expect(await add(dec648)).toEqual({ ok: false, error: 'unknown_compiles_into' });
    await add(dec1083);
    expect((await add(dec648)).ok).toBe(true);
  });

  it.each([
    ['invalid_code', { code: 'LEY-87' }],
    ['invalid_code', { code: 'ley-87-1993' }],
    ['invalid_title', { title: '  ' }],
    ['invalid_kind', { kind: 'decree' }],
    ['invalid_url', { url: 'http://cancilleria.gov.co/ley.htm' }],
    ['invalid_url', { url: 'no es una URL' }],
    ['source_host_not_allowed', { url: 'https://example.com/ley.htm' }],
    ['invalid_article_prefix', { articlePrefixes: ['2.2.21'] }],
    ['invalid_compiles_into', { compilesInto: 'LEY-87-1993' }],
  ] as const)('rejects %s without storing', async (error, overrides) => {
    const { regulations, add } = setup();

    expect(await add({ ...ley87, ...overrides })).toEqual({ ok: false, error });
    expect(regulations.store.sources).toEqual([]);
  });

  it('registers a national guide, which has neither scope nor compiled decree', async () => {
    const { regulations, add } = setup();

    const result = await add(testGuide);

    if (!result.ok) throw new Error(result.error);
    expect(regulations.store.sources).toEqual([
      { id: result.value.sourceId, ...testGuide, articlePrefixes: [] },
    ]);
  });

  it.each([
    ['invalid_kind', { kind: 'law' }],
    ['invalid_kind', { code: 'LEY-87-1993' }],
    ['invalid_article_prefix', { articlePrefixes: ['5.2.'] }],
    ['invalid_compiles_into', { compilesInto: 'DEC-1083-2015' }],
  ] as const)('rejects a guide with %s without storing', async (error, overrides) => {
    const { regulations, add } = setup();

    expect(await add({ ...testGuide, ...overrides })).toEqual({ ok: false, error });
    expect(regulations.store.sources).toEqual([]);
  });
});
