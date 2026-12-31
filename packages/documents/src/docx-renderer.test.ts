import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { childrenOf } from '../test/isolation/children.ts';
import {
  documentXmlOf,
  externalRels,
  makeDocx,
  paragraphsOf,
  tableXml,
} from '../test/make-docx.ts';
import { type FillData, fillDocxTemplate, fillLimits } from './docx-renderer.ts';
import { inspectDocxTemplate } from './docx-template-inspector.ts';
import { readPdfLayout } from './pdf-layout-reader.ts';

const filled = async (docx: Uint8Array, data: FillData) => {
  const result = await fillDocxTemplate(docx, data);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('fillDocxTemplate', { timeout: 30_000 }, () => {
  it('fills texts, in a process of its own, gone when it answers (CA1)', async () => {
    const docx = makeDocx(['Líder: {leadAuditor}', 'Alcance: {scope}']);

    const bytes = await filled(docx, { leadAuditor: 'Ana Ruiz', scope: 'Contratación' });

    expect(paragraphsOf(bytes)).toEqual(['Líder: Ana Ruiz', 'Alcance: Contratación']);
    expect(childrenOf(process.pid)).toEqual([]);
  });

  it.each([
    [0, []],
    [2, ['Apertura', 'Cierre']],
  ])('repeats a table row %i times', async (_times, activities) => {
    const docx = makeDocx([], {
      bodyXml: tableXml([
        ['Actividad', 'Lugar'],
        ['{#agenda}{activity}', '{place}{/agenda}'],
        ['Fin'],
      ]),
    });

    const bytes = await filled(docx, {
      agenda: activities.map((activity) => ({ activity, place: 'Sala' })),
    });

    expect(documentXmlOf(bytes).match(/<w:tr>/g)).toHaveLength(2 + activities.length);
    expect(paragraphsOf(bytes)).toEqual([
      'Actividad',
      'Lugar',
      ...activities.flatMap((activity) => [activity, 'Sala']),
      'Fin',
    ]);
  });

  it('shows a section only when its condition holds', async () => {
    const docx = makeDocx(['{#approved}Aprobado{/approved}{^approved}Pendiente{/approved}']);

    expect(paragraphsOf(await filled(docx, { approved: true }))).toEqual(['Aprobado']);
    expect(paragraphsOf(await filled(docx, { approved: false }))).toEqual(['Pendiente']);
  });

  it('keeps the line to write on while a text is empty', async () => {
    const docx = makeDocx(['Fecha: {date}{^date}_____{/date}']);

    expect(paragraphsOf(await filled(docx, { date: '' }))).toEqual(['Fecha: _____']);
    expect(paragraphsOf(await filled(docx, { date: '2027-01-15' }))).toEqual(['Fecha: 2027-01-15']);
  });

  it('leaves an empty paragraph where photos are missing: a cell without one is a broken file', async () => {
    const docx = makeDocx([], { bodyXml: tableXml([['{@signature}'], ['Firma']]) });

    const bytes = await filled(docx, { signature: '' });

    expect(documentXmlOf(bytes)).toMatch(/<w:tc><w:p(?:\/>|>.*?<\/w:p>)<\/w:tc>/s);
    expect(paragraphsOf(bytes).at(-1)).toBe('Firma');
  });

  it('leaves nothing where a field has no value (CA1)', async () => {
    const docx = makeDocx(['Objetivo: {objective}', '{#agenda}', '{activity}', '{/agenda}', 'Fin']);

    const bytes = await filled(docx, {});

    expect(paragraphsOf(bytes)).toEqual(['Objetivo: ', 'Fin']);
    expect(documentXmlOf(bytes)).not.toMatch(/undefined|[{}]/);
  });

  it('writes any text as text (CA8)', async () => {
    const docx = makeDocx(['{scope}']);
    const scope = '<w:p/> & "Ley 87"\n{objective}\tfin\u0000\u0007\uFFFE\uD800';

    const bytes = await filled(docx, { scope });

    expect(paragraphsOf(bytes)).toEqual(['<w:p/> & "Ley 87"\n{objective}\tfin']);
    expect((await inspectDocxTemplate(bytes)).ok).toBe(true);
  });

  it('never takes a text as XML, not even where the design asks for photos (CA8)', async () => {
    const bytes = await filled(makeDocx(['{@scope}', 'Fin']), {
      scope: '<w:p><w:r><w:t>X</w:t></w:r></w:p>',
    });

    expect(paragraphsOf(bytes)).toEqual(['Fin']);
  });

  it('cleans the texts inside a list too', async () => {
    const docx = makeDocx(['{#agenda}{activity}{/agenda}']);

    expect(paragraphsOf(await filled(docx, { agenda: [{ activity: 'Visita\u0001' }] }))).toEqual([
      'Visita',
    ]);
  });

  it('keeps the other parts of the design', async () => {
    const docx = makeDocx(['{scope}'], { extraFiles: { 'word/media/logo.png': 'logo' } });

    const bytes = await filled(docx, { scope: 'x' });

    expect(new PizZip(bytes).file('word/media/logo.png')?.asText()).toBe('logo');
  });

  it.each([
    ['is not a .docx', new TextEncoder().encode('hola')],
    ['has broken tags', makeDocx(['{scope'])],
    [
      'links content outside the file (CA9)',
      makeDocx(['{scope}'], {
        extraFiles: { 'word/_rels/document.xml.rels': externalRels('image', 'http://10.0.0.1/a') },
      }),
    ],
  ])('refuses a design that %s', async (_case, docx) => {
    expect(await fillDocxTemplate(docx, { scope: 'x' })).toEqual({
      ok: false,
      error: 'invalid_template',
    });
  });

  it('refuses data over the limit without opening a process', async () => {
    const filling = fillDocxTemplate(makeDocx(['{scope}']), {
      scope: 'á'.repeat(fillLimits.maxDataBytes / 2),
    });

    expect(childrenOf(process.pid)).toEqual([]);
    expect(await filling).toEqual({ ok: false, error: 'too_large' });
  });

  it('refuses a result over the limit', async () => {
    // Random bytes: what a deflate cannot shrink.
    const media = crypto.getRandomValues(new Uint8Array(60_000));
    const docx = makeDocx(['{scope}'], { extraFiles: { 'word/media/a.png': media } });

    expect(
      await fillDocxTemplate(docx, { scope: 'x' }, { ...fillLimits, maxResultBytes: 50_000 }),
    ).toEqual({ ok: false, error: 'too_large' });
  });

  it('shares the turn with the readers of files', async () => {
    const filling = filled(makeDocx(['{scope}']), { scope: 'x' });

    expect(
      await readPdfLayout(new TextEncoder().encode('%PDF-1.7'), {
        maxBytes: 100,
        maxPages: 1,
        timeoutMs: 1000,
        maxMemoryMb: 512,
        turnTimeoutMs: 1,
      }),
    ).toEqual({ ok: false, error: 'busy' });
    await filling;
  });
});
