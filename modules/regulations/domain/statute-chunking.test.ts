import { describe, expect, it } from 'vitest';
import type { LayoutLine } from './document-layout.ts';
import { chunkStatute } from './statute-chunking.ts';

const document = { title: 'Estatuto de Auditoría Interna' };

let top = 100;
const line = (page: number, text: string, bold: string | null = null): LayoutLine => {
  top += 14;
  return { page, top, x0: 85, text, bold, column: 'main' };
};
const bold = (page: number, text: string) => line(page, text, text);

const lines: LayoutLine[] = [
  bold(1, 'ESTATUTO DE AUDITORÍA INTERNA'),
  line(1, 'Estatuto de Auditoría Interna – Versión 2'),
  bold(2, 'CONTENIDO'),
  bold(2, 'INTRODUCCIÓN'),
  line(2, '1. MARCO LEGAL', '1.'),
  line(2, '2.1. Objetivo del Estatuto de Auditoría Interna.', '2.1.'),
  bold(3, 'INTRODUCCIÓN'),
  line(3, 'El presente Estatuto compila el marco normativo vigente.'),
  bold(3, '1. MARCO LEGAL'),
  bold(3, 'LEYES:'),
  line(3, '• Ley 87 de 1993'),
  bold(4, '2. OBJETIVOS'),
  bold(4, '2.1. Objetivo del Estatuto de Auditoría Interna.'),
  line(4, 'Establecer los lineamientos de la actividad de auditoría.'),
  bold(4, '2.2. Objetivo de la Secretaría de Evaluación y Control.'),
  line(4, 'Evaluar el sistema de control interno:'),
  line(5, 'a. Desarrollar diagnósticos de las fortalezas.', 'a.'),
  bold(5, '3. PROPÓSITO Y ALCANCE'),
  bold(5, '3.1. Alcance de los servicios de la auditoría interna.'),
  bold(5, '3.1.1. Servicios de aseguramiento.'),
  line(5, 'Evaluación objetiva de las evidencias.'),
  bold(6, '3.1.2 Servicios de consultoría.'),
  line(6, 'Asesoría a la administración.'),
  bold(6, '5. ROLES DE LA SECRETARÍA'),
  line(6, '1. Liderazgo estratégico: Promover el mejoramiento.', '1. Liderazgo estratégico:'),
  bold(6, '1. Enfoque hacia la prevención'),
  line(7, 'Elaborar herramientas de prevención.'),
];

const chunks = () => chunkStatute(document, lines);
const pathOf = (c: { locator: { path: string } }) => c.locator.path;

describe('chunkStatute', () => {
  it('cuts one section per bold numeral that continues the outline, with its parents in the path', () => {
    expect(chunks().map(pathOf)).toEqual([
      'Portada y contenido',
      'INTRODUCCIÓN',
      '1. MARCO LEGAL',
      '2. OBJETIVOS › 2.1. Objetivo del Estatuto de Auditoría Interna',
      '2. OBJETIVOS › 2.2. Objetivo de la Secretaría de Evaluación y Control',
      '3. PROPÓSITO Y ALCANCE › 3.1. Alcance de los servicios de la auditoría interna › 3.1.1. Servicios de aseguramiento',
      '3. PROPÓSITO Y ALCANCE › 3.1. Alcance de los servicios de la auditoría interna › 3.1.2. Servicios de consultoría',
      '5. ROLES DE LA SECRETARÍA',
    ]);
  });

  it('keeps the cover and the table of contents without a vector', () => {
    expect(chunks()[0]).toMatchObject({
      ordinal: 0,
      indexable: false,
      locator: { kind: 'document_section', pages: [1, 2] },
    });
    expect(
      chunks()
        .slice(1)
        .every((c) => c.indexable),
    ).toBe(true);
  });

  it('keeps literals and lists inside their section, across pages', () => {
    const objective = chunks().find((c) =>
      pathOf(c).endsWith('2.2. Objetivo de la Secretaría de Evaluación y Control'),
    );

    expect(objective).toMatchObject({
      heading:
        'Estatuto de Auditoría Interna — 2. OBJETIVOS › 2.2. Objetivo de la Secretaría de Evaluación y Control',
      body: 'Evaluar el sistema de control interno:\na. Desarrollar diagnósticos de las fortalezas.',
      locator: { pages: [4, 5] },
    });
  });

  it('reads a numbered bold line that breaks the outline as body text', () => {
    expect(chunks().at(-1)?.body).toBe(
      [
        '1. Liderazgo estratégico: Promover el mejoramiento.',
        '1. Enfoque hacia la prevención',
        'Elaborar herramientas de prevención.',
      ].join('\n'),
    );
  });
});
