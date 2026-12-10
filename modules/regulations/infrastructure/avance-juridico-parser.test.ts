import { describe, expect, it } from 'vitest';
import { createAvanceJuridicoParser } from './avance-juridico-parser.ts';

// The normogram serves Latin-1 without a charset in the header.
const latin1 = (html: string) => Uint8Array.from(html, (c) => c.charCodeAt(0));
const page = (body: string, around = '') =>
  latin1(
    `<html><head><title>x</title></head><body>${around}` +
      '<p>&Uacute;ltima actualizaci&oacute;n: 30 de septiembre de 2024 - (Diario Oficial No. 52)</p>' +
      `<!--Inicio documento-->${body}<!--Fin documento-->${around}</body></html>`,
  );
const parser = createAvanceJuridicoParser();
const parse = (body: string, around = '') =>
  parser.parse({ bytes: page(body, around), contentType: 'text/html' });

const ley = `
<p class="centrado"><span class="b_aj">LEY 87 DE 1993 </span></p>
<p class="centrado"><span class="b_aj">DECRETA: </span></p>
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o. DEFINICI&Oacute;N DEL CONTROL INTERNO.</A> Se entiende por control interno el sistema.</p>
<div><a class="caja_vja_encabezado" href="javascript:insRow2()">Notas de Vigencia</a></div>
<table id="Table2" class="caja_vja_v" cellPadding=10 width="100%"></table>
<p><span class="b_aj">PAR&Aacute;GRAFO.</span> El control interno se expresar&aacute;.</p>
<p><a class="bookmarkaj" name="2">ART&Iacute;CULO 2o. OBJETIVOS.</A> Se orientar&aacute; a los siguientes objetivos:</p>
<p>a) Proteger los recursos de la organizaci&oacute;n; </p>
<p>b)&#160;Garantizar la eficacia;</p>
<p class="centrado"><span class="b_aj">CAP&Iacute;TULO 2.</span></p>
<p>Publ&iacute;quese y c&uacute;mplase.</p>
<p>El Presidente,</p>`;

describe('avance-juridico parser', () => {
  it('reads the preamble, the articles with their titles, the literals and the closing', () => {
    const parsed = parse(ley);

    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.text).toEqual({
      preamble: [{ text: 'LEY 87 DE 1993' }, { text: 'DECRETA:' }],
      articles: [
        {
          number: '1',
          title: 'DEFINICIÓN DEL CONTROL INTERNO',
          segments: [
            {
              quoted: false,
              paragraphs: [
                {
                  text: 'ARTÍCULO 1o. DEFINICIÓN DEL CONTROL INTERNO. Se entiende por control interno el sistema.',
                },
                { text: 'PARÁGRAFO. El control interno se expresará.' },
              ],
            },
          ],
        },
        {
          number: '2',
          title: 'OBJETIVOS',
          segments: [
            {
              quoted: false,
              paragraphs: [
                { text: 'ARTÍCULO 2o. OBJETIVOS. Se orientará a los siguientes objetivos:' },
                { text: 'a) Proteger los recursos de la organización;', literal: 'a' },
                { text: 'b) Garantizar la eficacia;', literal: 'b' },
              ],
            },
          ],
        },
      ],
      closing: [{ text: 'Publíquese y cúmplase.' }, { text: 'El Presidente,' }],
    });
    expect(parsed.value.publisherUpdatedOn).toBe('2024-09-30');
  });

  it('reads decimal articles anchored without bookmark class, and numerals', () => {
    const parsed = parse(`
<p class="centrado"><a class="bookmarkaj" name="T&Iacute;TULO 2.2.22">T&Iacute;TULO 22. </A></p>
<p><span class="b_aj"><A name="2.2.22.1.3">ART&Iacute;CULO 2.2.22.1.3 CONSEJO PARA LA GESTI&Oacute;N.</A> </span>&lt;Art&iacute;culo modificado por el art&iacute;culo <A href="decreto_1499_2017.htm#1" >1</A> del Decreto 1499 de 2017&gt; Estar&aacute; conformado as&iacute;: </p>
<p>1. Ministerio de Hacienda </p>
<p>10. Contadur&iacute;a General de la Naci&oacute;n </p>
<p class="centrado"><a class="bookmarkaj" name="CAP&Iacute;TULO 2.2.22.2">CAP&Iacute;TULO 2. </A></p>
<p><a class="bookmarkaj" name="2.2.22.2.1">ART&Iacute;CULO 2.2.22.2.1. POL&Iacute;TICAS.</A> Texto.</p>`);

    if (!parsed.ok) throw new Error(parsed.error);
    const [first, second] = parsed.value.text.articles;
    expect(first?.number).toBe('2.2.22.1.3');
    expect(first?.title).toBe('CONSEJO PARA LA GESTIÓN');
    expect(first?.segments[0]?.paragraphs).toEqual([
      {
        text: 'ARTÍCULO 2.2.22.1.3 CONSEJO PARA LA GESTIÓN. <Artículo modificado por el artículo 1 del Decreto 1499 de 2017> Estará conformado así:',
      },
      { text: '1. Ministerio de Hacienda', numeral: '1' },
      { text: '10. Contaduría General de la Nación', numeral: '10' },
    ]);
    expect(second).toMatchObject({ number: '2.2.22.2.1', title: 'POLÍTICAS' });
    expect(parsed.value.text.preamble).toEqual([{ text: 'TÍTULO 22.' }]);
  });

  it('drops the second copy of a paragraph the publisher repeats in the same article', () => {
    const parsed = parse(`
<p><a class="bookmarkaj" name="11">ART&Iacute;CULO 11. DESIGNACI&Oacute;N.</A> El Presidente designar&aacute; al jefe.</p>
<p>Cuando se trate de entidades territoriales, por la m&aacute;xima autoridad.</p>
<p>El Presidente designar&aacute; al jefe.</p>
<p>Cuando se trate de entidades territoriales, <U>por la m&aacute;xima autoridad</U>.</p>
<p><a class="bookmarkaj" name="12">ART&Iacute;CULO 12. FUNCIONES.</A> Texto.</p>
<p>Cuando se trate de entidades territoriales, por la m&aacute;xima autoridad.</p>`);

    if (!parsed.ok) throw new Error(parsed.error);
    const [eleven, twelve] = parsed.value.text.articles;
    expect(eleven?.segments[0]?.paragraphs.map((p) => p.text)).toEqual([
      'ARTÍCULO 11. DESIGNACIÓN. El Presidente designará al jefe.',
      'Cuando se trate de entidades territoriales, por la máxima autoridad.',
    ]);
    expect(twelve?.segments[0]?.paragraphs).toHaveLength(2);
  });

  it('marks the text a decree writes into another as quoted segments with their compiled article', () => {
    const parsed = parse(`
<p><a class="bookmarkaj" name="4">ART&Iacute;CULO 4o.</A> Adici&oacute;nese el Cap&iacute;tulo 1 del T&iacute;tulo 21 del Decreto 1083 de 2015, con los siguientes art&iacute;culos:</p>
<p><B>&ldquo;Art&iacute;culo 2.2.21.1.4 <span class="i_aj">Informe ejecutivo anual.</span></B> El Jefe presentar&aacute; el informe.</p>
<p>Art&iacute;culo 2.2.21.1.5 Comit&eacute;. Las entidades establecer&aacute;n:</p>
<p>a) Aprobar el plan;</p>
<p><a class="bookmarkaj" name="5">ART&Iacute;CULO 5o.</A> Adici&oacute;nese el art&iacute;culo 2.2.21.2.2 del Decreto 1083 de 2015, con el siguiente literal:</p>
<p>&ldquo;f) Comit&eacute;s sectoriales de auditor&iacute;a.&rdquo;</p>
<p><a class="bookmarkaj" name="1">ART&Iacute;CULO 1o.</A> Sustituir el T&iacute;tulo 22 del Decreto 1083 de 2015, el cual quedar&aacute; as&iacute;:</p>
<p>&ldquo;T&Iacute;TULO 22.</p>
<p>Art&iacute;culo 2.2.22.1.1 Sistema de Gesti&oacute;n. Texto.</p>`);

    if (!parsed.ok) throw new Error(parsed.error);
    const segments = parsed.value.text.articles.map((a) =>
      a.segments.map((s) => [s.quoted, s.compiledArticle ?? null, s.paragraphs.length]),
    );
    expect(segments).toEqual([
      [
        [false, null, 1],
        [true, '2.2.21.1.4', 1],
        [true, '2.2.21.1.5', 2],
      ],
      [
        [false, null, 1],
        [true, '2.2.21.2.2', 1],
      ],
      [
        [false, null, 1],
        [true, null, 1],
        [true, '2.2.22.1.1', 1],
      ],
    ]);
  });

  it('hashes the normalized text: other markup or ads around it give the same hash', () => {
    const plain = parse(ley);
    const decorated = parse(
      ley.replaceAll('<p>', '<p style="x">').replaceAll('</p>', ' \r\n </p>'),
      '<div>Anuncio distinto</div>',
    );
    const changed = parse(ley.replace('Garantizar la eficacia', 'Garantizar la eficiencia'));

    if (!plain.ok || !decorated.ok || !changed.ok) throw new Error('expected parsed pages');
    expect(decorated.value.contentSha256).toBe(plain.value.contentSha256);
    expect(changed.value.contentSha256).not.toBe(plain.value.contentSha256);
    expect(plain.value.contentSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('decodes UTF-8 when the header says so', () => {
    const html = `<!--Inicio documento--><p><a name="1">ARTÍCULO 1o. DEFINICIÓN.</a> Texto.</p><!--Fin documento-->`;

    const parsed = parser.parse({
      bytes: new TextEncoder().encode(html),
      contentType: 'text/html; charset=UTF-8',
    });

    expect(parsed.ok && parsed.value.text.articles[0]?.title).toBe('DEFINICIÓN');
  });

  it.each([
    ['markers_not_found', latin1('<p><a name="1">ART&Iacute;CULO 1o.</a> Texto.</p>')],
    ['unknown_entity', page('<p><a name="1">ART&Iacute;CULO 1o.</a> &inventada; texto.</p>')],
    ['no_articles', page('<p>Solo un texto sin art&iacute;culos.</p>')],
  ])('fails with %s', (error, bytes) => {
    expect(parser.parse({ bytes, contentType: 'text/html' })).toEqual({ ok: false, error });
  });
});
