import { describe, expect, it } from 'vitest';
import type { LayoutColumn, LayoutLine } from './document-layout.ts';
import { chunkProcedure } from './procedure-chunking.ts';

const document = { title: 'Procedimiento para las Auditorías Internas' };

let top = 100;
const line = (
  page: number,
  text: string,
  options: { bold?: string; column?: LayoutColumn } = {},
): LayoutLine => {
  top += 14;
  return {
    page,
    top,
    x0: options.column === 'responsible' ? 390 : options.column === 'record' ? 480 : 57,
    text,
    bold: options.bold ?? null,
    column: options.column ?? 'main',
  };
};
const heading = (page: number, text: string) => line(page, text, { bold: text });

const lines: LayoutLine[] = [
  heading(1, '1. OBJETIVO'),
  line(1, 'Describir la metodología para realizar las Auditorías Internas.'),
  heading(1, '4. DEFINICIONES Y TÉRMINOS'),
  line(1, 'Auditor: Persona con la competencia para llevar a cabo una Auditoría.', {
    bold: 'Auditor:',
  }),
  line(1, 'Auditoría : Proceso sistemático, independiente y documentado.', { bold: 'Auditoría' }),
  line(1, 'Revisado por: Profesional Universitario Aprobado por: Representante', {
    bold: 'Revisado por:',
  }),
  line(1, 'cada Sistema'),
  line(2, 'Hallazgo: Resultado de la evaluación de la evidencia.', { bold: 'Hallazgo:' }),
  heading(2, '5. CONTENIDO'),
  line(2, '8. Realizar la Reunión de Cierre: El auditor presenta', {
    bold: '8. Realizar la Reunión de Cierre:',
  }),
  line(2, 'Auditor', { column: 'responsible' }),
  line(2, 'los resultados al auditado.'),
  line(2, 'FO-EM-05', { column: 'record' }),
  line(3, 'Informe de', { column: 'record' }),
  line(3, 'continúa en la página siguiente.'),
  line(3, '9. Elaborar el Informe de Auditoría', { bold: '9. Elaborar el Informe de Auditoría' }),
  line(3, 'Interna: El auditor redacta el informe.', { bold: 'Interna:' }),
  line(3, '8. Realizar la Reunión de Cierre: Para auditorías de calidad', {
    bold: '8. Realizar la Reunión de Cierre:',
  }),
  heading(4, '6. DOCUMENTOS DE REFERENCIA'),
  line(4, '• Ley 87 de 1993'),
];

const sections = () => chunkProcedure(document, lines);
const sectionAt = (path: string) => {
  const found = sections().find((c) => c.locator.path === path);
  if (!found) throw new Error(`no section ${path}`);
  return found;
};

describe('chunkProcedure', () => {
  it('cuts one section per top-level numeral, in order, with its pages', () => {
    expect(sections().map((c) => c.locator.path)).toEqual([
      '1. OBJETIVO',
      '4. DEFINICIONES Y TÉRMINOS',
      '4. DEFINICIONES Y TÉRMINOS › Definición «Auditor»',
      '4. DEFINICIONES Y TÉRMINOS › Definición «Auditoría»',
      '4. DEFINICIONES Y TÉRMINOS › Definición «Hallazgo»',
      '5. CONTENIDO',
      '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»',
      '5. CONTENIDO › Actividad 9 «Elaborar el Informe de Auditoría Interna»',
      '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre» (2)',
      '6. DOCUMENTOS DE REFERENCIA',
    ]);
    expect(sectionAt('1. OBJETIVO')).toMatchObject({
      ordinal: 0,
      heading: 'Procedimiento para las Auditorías Internas — 1. OBJETIVO',
      body: '1. OBJETIVO\nDescribir la metodología para realizar las Auditorías Internas.',
      locator: { kind: 'document_section', pages: [1] },
      indexable: true,
    });
  });

  it('gives each definition its own section, whether the colon is bold or not', () => {
    expect(sectionAt('4. DEFINICIONES Y TÉRMINOS › Definición «Auditoría»').body).toBe(
      'Auditoría : Proceso sistemático, independiente y documentado.',
    );
  });

  it('leaves out the signature block of the page, and goes on on the next page', () => {
    const auditor = sectionAt('4. DEFINICIONES Y TÉRMINOS › Definición «Auditoría»');
    expect(auditor.body).not.toMatch(/Revisado|cada Sistema/);
    expect(sectionAt('4. DEFINICIONES Y TÉRMINOS › Definición «Hallazgo»').locator.pages).toEqual([
      2,
    ]);
  });

  it('names activities by title, even on two lines, and keeps the responsible and record columns', () => {
    const closing = sectionAt('5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»');
    expect(closing.body).toBe(
      [
        '8. Realizar la Reunión de Cierre: El auditor presenta',
        'los resultados al auditado.',
        'continúa en la página siguiente.',
        'Responsable: Auditor',
        'Registro: FO-EM-05 Informe de',
      ].join('\n'),
    );
    expect(closing.locator.pages).toEqual([2, 3]);
    expect(
      sectionAt('5. CONTENIDO › Actividad 9 «Elaborar el Informe de Auditoría Interna»').body,
    ).toBe('9. Elaborar el Informe de Auditoría\nInterna: El auditor redacta el informe.');
  });

  it('sets text before the first numeral apart, without a vector', () => {
    const chunks = chunkProcedure(document, [line(1, 'PROCEDIMIENTO SIN TÍTULO'), ...lines]);

    expect(chunks[0]).toMatchObject({
      locator: { path: 'Encabezado', pages: [1] },
      indexable: false,
    });
    expect(chunks.slice(1).every((c) => c.indexable)).toBe(true);
  });
});
