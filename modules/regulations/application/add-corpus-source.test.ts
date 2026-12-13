import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { createInMemoryRegulations, testGuide } from './testing/index.ts';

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
    add: (input: Parameters<typeof addCorpusSource>[1]) => addCorpusSource(regulations.deps, input),
  };
}

describe('addCorpusSource', () => {
  it('registers a source with its scope', async () => {
    const { regulations, add } = setup();

    const result = await add(dec1083);

    if (!result.ok) throw new Error(result.error);
    expect(result.value.created).toBe(true);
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

  it('answers the same source when repeated with the same data, and a conflict with other data', async () => {
    const { regulations, add } = setup();
    const first = await add(ley87);

    const same = await add({ ...ley87, title: '  Ley 87 de 1993 ' });
    const other = await add({ ...ley87, title: 'Ley 87' });

    if (!first.ok || !same.ok) throw new Error('expected the source');
    expect(same.value).toEqual({ sourceId: first.value.sourceId, created: false });
    expect(other).toEqual({ ok: false, error: 'source_conflict' });
    expect(regulations.store.sources).toHaveLength(1);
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
