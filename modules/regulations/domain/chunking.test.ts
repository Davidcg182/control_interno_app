import { describe, expect, it } from 'vitest';
import { chunkRegulation, embeddingTextOf } from './chunking.ts';
import type { RegulationText } from './regulation-text.ts';

const law = {
  code: 'LEY-87-1993',
  title: 'Ley 87 de 1993',
  articlePrefixes: [],
} as const;

const p = (text: string, mark: { literal?: string; numeral?: string } = {}) => ({ text, ...mark });

const ley87: RegulationText = {
  preamble: [p('LEY 87 DE 1993'), p('EL CONGRESO DE COLOMBIA, DECRETA:')],
  articles: [
    {
      number: '12',
      title: 'FUNCIONES DE LOS AUDITORES INTERNOS',
      segments: [
        {
          quoted: false,
          paragraphs: [
            p('Serán funciones del asesor las siguientes:'),
            p('a) Planear, dirigir y organizar la verificación;', { literal: 'a' }),
            p('b) Verificar que el sistema esté formalmente establecido;', { literal: 'b' }),
            p('PARÁGRAFO. En ningún caso podrá el auditor participar en autorizaciones.'),
          ],
        },
      ],
    },
  ],
  closing: [p('Publíquese y cúmplase.')],
};

describe('chunkRegulation', () => {
  it('splits an article into its introduction, one chunk per literal and its paragraph', () => {
    const chunks = chunkRegulation(law, ley87).filter((c) => c.locator.kind === 'article');

    expect(chunks.map((c) => [c.locator, c.body])).toEqual([
      [{ kind: 'article', article: '12' }, 'Serán funciones del asesor las siguientes:'],
      [
        { kind: 'article', article: '12', literal: 'a' },
        'a) Planear, dirigir y organizar la verificación;',
      ],
      [
        { kind: 'article', article: '12', literal: 'b' },
        'b) Verificar que el sistema esté formalmente establecido;',
      ],
      [
        { kind: 'article', article: '12' },
        'PARÁGRAFO. En ningún caso podrá el auditor participar en autorizaciones.',
      ],
    ]);
    expect(chunks.every((c) => c.indexable)).toBe(true);
  });

  it('prefixes every chunk with the norm, the article and its title in sentence case', () => {
    const chunks = chunkRegulation(law, ley87).filter((c) => c.locator.kind === 'article');

    for (const chunk of chunks) {
      expect(chunk.heading).toBe(
        'Ley 87 de 1993 — Artículo 12. Funciones de los auditores internos',
      );
    }
  });

  it('keeps the preamble and the closing as non-indexable sections, numbered in order', () => {
    const chunks = chunkRegulation(law, ley87);

    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(chunks[0]).toMatchObject({
      locator: { kind: 'section', section: 'preamble' },
      body: 'LEY 87 DE 1993\nEL CONGRESO DE COLOMBIA, DECRETA:',
      indexable: false,
    });
    expect(chunks.at(-1)).toMatchObject({
      locator: { kind: 'section', section: 'closing' },
      body: 'Publíquese y cúmplase.',
      indexable: false,
    });
  });

  it('splits numerals like literals and keeps a decimal article number', () => {
    const decree = { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015', articlePrefixes: [] };
    const text: RegulationText = {
      preamble: [],
      articles: [
        {
          number: '2.2.22.1.3',
          title: 'Consejo para la gestión',
          segments: [
            {
              quoted: false,
              paragraphs: [
                p('Estará conformado así:'),
                p('1. Ministerio de Hacienda', { numeral: '1' }),
                p('2. Ministerio TIC', { numeral: '2' }),
              ],
            },
          ],
        },
      ],
      closing: [],
    };

    const chunks = chunkRegulation(decree, text);

    expect(chunks.map((c) => c.locator)).toEqual([
      { kind: 'article', article: '2.2.22.1.3' },
      { kind: 'article', article: '2.2.22.1.3', numeral: '1' },
      { kind: 'article', article: '2.2.22.1.3', numeral: '2' },
    ]);
    expect(chunks[0]?.heading).toBe(
      'Decreto 1083 de 2015 — Artículo 2.2.22.1.3. Consejo para la gestión',
    );
  });

  it('keeps only the articles under the source prefixes, preamble and closing included', () => {
    const decree = {
      code: 'DEC-1083-2015',
      title: 'Decreto 1083 de 2015',
      articlePrefixes: ['2.2.21.', '2.2.23.'],
    };
    const article = (number: string) => ({
      number,
      title: '',
      segments: [{ quoted: false, paragraphs: [p(`Texto ${number}`)] }],
    });
    const text: RegulationText = {
      preamble: [p('DECRETO 1083 DE 2015')],
      articles: ['2.2.5.5.50', '2.2.21.4.9', '2.2.22.1.1', '2.2.23.1', '2.2.210.1'].map(article),
      closing: [p('Publíquese y cúmplase.')],
    };

    const chunks = chunkRegulation(decree, text);

    expect(
      chunks.flatMap((c) => (c.locator.kind === 'article' ? [c.locator.article] : [])),
    ).toEqual(['2.2.21.4.9', '2.2.23.1']);
    expect(chunks).toHaveLength(4);
    expect(chunks[1]?.heading).toBe('Decreto 1083 de 2015 — Artículo 2.2.21.4.9');
  });

  describe('with nested lists, notes and repeals', () => {
    const dec1083 = {
      code: 'DEC-1083-2015',
      title: 'Decreto 1083 de 2015',
      articlePrefixes: [],
    } as const;
    const article = (number: string, paragraphs: ReturnType<typeof p>[]): RegulationText => ({
      preamble: [],
      articles: [{ number, title: 'FACILITADORES', segments: [{ quoted: false, paragraphs }] }],
      closing: [],
    });
    const rows = (text: RegulationText) =>
      chunkRegulation(dec1083, text).map((c) => ({
        locator: c.locator,
        indexable: c.indexable,
        context: c.heading.split(' — ')[2],
      }));

    it('nests the literals under the numeral that introduces them and gives them its lead-in', () => {
      const text = article('2.2.21.2.4', [
        p('ARTÍCULO 2.2.21.2.4 FACILITADORES. Los facilitadores son:'),
        p('1. El Departamento Administrativo de la Función Pública, al cual corresponde:', {
          numeral: '1',
        }),
        p('a) Brindar asesoría;', { literal: 'a' }),
        p('b) Preparar el informe;', { literal: 'b' }),
        p('2. La Procuraduría General de la Nación.', { numeral: '2' }),
        p('3. La Oficina de Control Interno, a la cual le corresponde:', { numeral: '3' }),
        p('a) Medir y evaluar los controles;', { literal: 'a' }),
      ]);

      expect(rows(text)).toEqual([
        {
          locator: { kind: 'article', article: '2.2.21.2.4' },
          indexable: true,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '1' },
          indexable: false,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '1', literal: 'a' },
          indexable: true,
          context: '1. El Departamento Administrativo de la Función Pública, al cual corresponde:',
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '1', literal: 'b' },
          indexable: true,
          context: '1. El Departamento Administrativo de la Función Pública, al cual corresponde:',
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '2' },
          indexable: true,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '3' },
          indexable: false,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.2.4', numeral: '3', literal: 'a' },
          indexable: true,
          context: '3. La Oficina de Control Interno, a la cual le corresponde:',
        },
      ]);
    });

    it('gives the literals of a PARÁGRAFO its lead-in and keeps the bullets of an item with it', () => {
      const text = article('2.2.21.3.5', [
        p('ARTÍCULO 2.2.21.3.5. ORGANIZACIÓN. La organización es una función.'),
        p('PARÁGRAFO. Los responsables de este proceso son:'),
        p('a) Todos los niveles en ejercicio del autocontrol deben:', { literal: 'a' }),
        p('-- Cumplir sus funciones.'),
        p('-- Administrar los recursos.'),
        p('b) La Oficina de Control Interno: evalúa la estructura.', { literal: 'b' }),
        p('Las demás dependencias apoyarán la evaluación.'),
      ]);

      const chunks = chunkRegulation(dec1083, text);

      expect(rows(text)).toEqual([
        {
          locator: { kind: 'article', article: '2.2.21.3.5' },
          indexable: true,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.3.5' },
          indexable: false,
          context: undefined,
        },
        {
          locator: { kind: 'article', article: '2.2.21.3.5', literal: 'a' },
          indexable: true,
          context: 'PARÁGRAFO. Los responsables de este proceso son:',
        },
        {
          locator: { kind: 'article', article: '2.2.21.3.5', literal: 'b' },
          indexable: true,
          context: 'PARÁGRAFO. Los responsables de este proceso son:',
        },
        {
          locator: { kind: 'article', article: '2.2.21.3.5' },
          indexable: true,
          context: undefined,
        },
      ]);
      expect(chunks[2]?.body).toBe(
        'a) Todos los niveles en ejercicio del autocontrol deben:\n-- Cumplir sus funciones.\n-- Administrar los recursos.',
      );
    });

    it('keeps repealed text and the compilation sources without a vector', () => {
      const text = article('2.2.21.6.1', [
        p(
          'ARTÍCULO 2.2.21.6.1. OBJETO. <Artículo derogado por el artículo 5 del Decreto 1499 de 2017>',
        ),
        p('4. <Numeral derogado por el artículo 5 del Decreto 1499 de 2017>', { numeral: '4' }),
        p('5. El Comité imparte lineamientos.', { numeral: '5' }),
        p('PARÁGRAFO 1o. <Parágrafo derogado por el artículo 166 del Decreto Ley 403 de 2020>'),
        p('<Inciso derogado por el artículo 5 del Decreto 1499 de 2017>'),
        p('(Decreto 2145 de 1999, artículo 12)'),
      ]);

      const chunks = chunkRegulation(dec1083, text);

      expect(chunks.map((c) => [c.body.slice(0, 14), c.indexable])).toEqual([
        ['ARTÍCULO 2.2.2', false],
        ['4. <Numeral de', false],
        ['5. El Comité i', true],
        ['PARÁGRAFO 1o. ', false],
        ['(Decreto 2145 ', false],
      ]);
    });

    it('embeds the text without the notes of the publisher', () => {
      expect(
        embeddingTextOf(
          'ARTÍCULO 11. DESIGNACIÓN. <Artículo modificado por el artículo 8o. de la Ley 1474 de 2011. El nuevo texto es el siguiente:> Para la verificación <sic> permanente.',
        ),
      ).toBe('ARTÍCULO 11. DESIGNACIÓN. Para la verificación permanente.');
    });
  });

  describe('in a decree compiled into another', () => {
    const modifier = {
      code: 'DEC-648-2017',
      title: 'Decreto 648 de 2017',
      articlePrefixes: [],
      compilesInto: 'DEC-1083-2015',
    };
    const text: RegulationText = {
      preamble: [],
      articles: [
        {
          number: '16',
          title: '',
          segments: [
            {
              quoted: false,
              paragraphs: [p('ARTÍCULO 16. Adiciónese al Capítulo 4 los siguientes artículos:')],
            },
            {
              quoted: true,
              compiledArticle: '2.2.21.4.8',
              paragraphs: [
                p('“Artículo 2.2.21.4.8 Instrumentos.'),
                p('a) Código de ética;', { literal: 'a' }),
              ],
            },
            {
              quoted: true,
              compiledArticle: '2.2.21.4.9',
              paragraphs: [p('Artículo 2.2.21.4.9 Informes.')],
            },
            { quoted: true, paragraphs: [p('“TÍTULO 5')] },
          ],
        },
      ],
      closing: [],
    };

    it('keeps its own text that only introduces the compiled articles and each of them without a vector', () => {
      const chunks = chunkRegulation(modifier, text);

      expect(chunks.map((c) => [c.locator, c.indexable])).toEqual([
        [{ kind: 'article', article: '16' }, false],
        [
          {
            kind: 'article',
            article: '16',
            compiledArticle: '2.2.21.4.8',
            compiledIn: 'DEC-1083-2015',
          },
          false,
        ],
        [
          {
            kind: 'article',
            article: '16',
            compiledArticle: '2.2.21.4.9',
            compiledIn: 'DEC-1083-2015',
          },
          false,
        ],
        [{ kind: 'article', article: '16' }, false],
      ]);
      expect(chunks[1]?.body).toBe('“Artículo 2.2.21.4.8 Instrumentos.\na) Código de ética;');
      expect(chunks[1]?.heading).toBe(
        'Decreto 648 de 2017 — Artículo 16 (Decreto 1083 de 2015, artículo 2.2.21.4.8)',
      );
    });

    it('treats quoted text as its own when the source compiles into nothing', () => {
      const { code, title, articlePrefixes } = modifier;

      const chunks = chunkRegulation({ code, title, articlePrefixes }, text);

      expect(chunks.every((c) => c.indexable)).toBe(true);
      expect(chunks.map((c) => c.locator)).toEqual([
        { kind: 'article', article: '16' },
        { kind: 'article', article: '16', literal: 'a' },
        { kind: 'article', article: '16' },
      ]);
    });
  });
});
