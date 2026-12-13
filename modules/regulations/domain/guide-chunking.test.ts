import { describe, expect, it } from 'vitest';
import type { DocumentChunk, LayoutLine } from './document-layout.ts';
import { chunkGuide } from './guide-chunking.ts';

const document = { title: 'Guía del DAFP' };

// Sizes of the Guide (spike/conclusion.md): body 11 pt with 24 pt between lines and 48 between
// paragraphs, titles 28, 14 and 12 pt, captions and footnotes 9 pt.
const at = (page: number, top: number, text: string, fontSize = 11): LayoutLine => ({
  page,
  top,
  x0: 51,
  text,
  bold: null,
  column: 'main',
  fontSize,
});
const row = (page: number, top: number, text: string, header = false): LayoutLine => ({
  ...at(page, top, text),
  table: { header },
});
const introduction = at(1, 107, 'Introducción', 28);

const summary = (chunks: readonly DocumentChunk[]) =>
  chunks.map((c) => [c.locator.path, c.indexable, c.locator.pages]);
const bodyOf = (chunks: readonly DocumentChunk[], path: string) =>
  chunks.find((c) => c.locator.path === path)?.body;

describe('chunkGuide', () => {
  it('keeps the cover and contents before the large "Introducción" and the annexes from "Anexos" without vector', () => {
    const chunks = chunkGuide(document, [
      at(1, 47, 'Tabla de Contenido', 28),
      at(1, 109, 'Introducción.......................3', 14),
      at(2, 107, 'Introducción', 28),
      at(2, 200, 'La auditoría interna agrega valor.'),
      at(3, 107, 'Anexos', 28),
      at(3, 169, 'Capítulo 2 – Dominio II', 14),
      at(3, 200, 'Formato de ejemplo.'),
    ]);

    expect(summary(chunks)).toEqual([
      ['Portada y contenido', false, [1]],
      ['Introducción', true, [2]],
      ['Anexos y referencias', false, [3]],
    ]);
    expect(chunks[1]).toMatchObject({
      ordinal: 1,
      heading: 'Guía del DAFP — Introducción',
      body: 'La auditoría interna agrega valor.',
    });
  });

  it('reads titles of one or two lines, with or without number, at three levels', () => {
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 200, 'Texto de la introducción.'),
      at(2, 107, 'Capítulo 3', 28),
      at(2, 227, 'Dominio III - Gobierno de', 28),
      at(2, 263, 'la Función de Auditoría', 28),
      at(3, 52, 'Texto del capítulo.'),
      at(3, 100, '3.1. Mandato y estatuto', 14),
      at(3, 150, 'Texto de 3.1.'),
      at(4, 181, '3.2 Afectaciones a la independencia de la función de auditoría', 14),
      at(4, 205, 'interna', 14),
      at(4, 250, 'Texto de 3.2.'),
      at(5, 107, 'Capítulo 4', 28),
      at(5, 227, 'Dominio IV- Gestión', 28),
      at(6, 51, 'Aseguramiento (Auditoría interna)', 12),
      at(6, 100, 'Texto del aseguramiento.'),
      at(6, 150, '4.2. Fase 1: Planeación anual', 14),
      at(6, 200, 'Paso 1: Conocimiento de la entidad', 12),
      at(6, 250, 'Texto del paso 1.'),
      at(7, 51, '4.2.1. Detalle de la fase.', 12),
      at(7, 100, 'Texto de 4.2.1.'),
    ]);

    const chapter3 = 'Capítulo 3. Dominio III - Gobierno de la Función de Auditoría';
    const phase = 'Capítulo 4. Dominio IV- Gestión › 4.2. Fase 1: Planeación anual';
    expect(summary(chunks)).toEqual([
      ['Introducción', true, [1]],
      [chapter3, true, [3]],
      [`${chapter3} › 3.1. Mandato y estatuto`, true, [3]],
      [
        `${chapter3} › 3.2. Afectaciones a la independencia de la función de auditoría interna`,
        true,
        [4],
      ],
      ['Capítulo 4. Dominio IV- Gestión › Aseguramiento (Auditoría interna)', true, [6]],
      [`${phase} › Paso 1: Conocimiento de la entidad`, true, [6]],
      [`${phase} › 4.2.1. Detalle de la fase`, true, [7]],
    ]);
  });

  it('keeps a box of three 12 pt lines and an 11 pt "Anexos:" line as text of their section', () => {
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 200, '5.1.2. Evaluación de riesgos', 12),
      at(1, 250, 'Texto previo.'),
      at(1, 555, 'Se probará la eficacia operativa de aquellos', 12),
      at(1, 579, 'controles que en su evaluación de diseño alcancen', 12),
      at(1, 603, 'una calificación mínima del 70%', 12),
      at(2, 52, 'Anexos: Formato de evaluación de controles.'),
    ]);

    expect(summary(chunks)).toEqual([
      ['Introducción › 5.1.2. Evaluación de riesgos', true, [1, 2]],
    ]);
    expect(chunks[0]?.body).toBe(
      'Texto previo.\n' +
        'Se probará la eficacia operativa de aquellos controles que en su evaluación de diseño alcancen una calificación mínima del 70%\n' +
        'Anexos: Formato de evaluación de controles.',
    );
  });

  it('joins a word split by the line-end hyphen and keeps a real hyphen', () => {
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 200, 'La función de Audi-'),
      at(1, 224, 'toría interna evalúa el MIPG -'),
      at(1, 248, 'dimensión 7- y el Em-'),
      at(1, 272, 'Sistema de Control.'),
      at(1, 320, 'Otro párrafo.'),
    ]);

    expect(bodyOf(chunks, 'Introducción')).toBe(
      'La función de Auditoría interna evalúa el MIPG - dimensión 7- y el Em- Sistema de Control.\n' +
        'Otro párrafo.',
    );
  });

  it('takes the footnotes out of the paragraph they cut and puts them at the end of the section', () => {
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 600, 'El jefe de control interno presenta los informes'),
      at(1, 624, 'al comité de coordinación y a la'),
      at(1, 699, '1 En el presente documento podrá aparecer la mención a “jefe de control', 9),
      at(1, 710, 'interno”.', 9),
      at(2, 52, 'representación legal de la entidad.'),
      at(2, 76, '2', 6),
      at(2, 100, 'Segundo párrafo.'),
    ]);

    expect(chunks[0]?.locator.pages).toEqual([1, 2]);
    expect(chunks[0]?.body).toBe(
      'El jefe de control interno presenta los informes al comité de coordinación y a la representación legal de la entidad.\n' +
        'Segundo párrafo.\n' +
        '1 En el presente documento podrá aparecer la mención a “jefe de control interno”.',
    );
  });

  it('gives each captioned table its own chunk, row by row, joining its continuation on the next page', () => {
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 150, 'Ver la Tabla 2.'),
      at(1, 200, 'Tabla 2. Expectativas de comportamientos relacionados con la', 9),
      at(1, 212, 'objetividad individual', 9),
      row(1, 250, 'Norma | Ejemplos', true),
      row(1, 250, 'Planificar | Tiene planes de Mejo- ramiento'),
      row(2, 52, 'Documentar | Papeles de trabajo'),
      at(2, 300, 'Fuente: Función Pública, 2025.', 9),
      at(2, 350, 'Texto después de la tabla.'),
      row(2, 400, 'Nivel de criticidad'),
      row(2, 400, 'Muy baja'),
      at(3, 66, 'Figura 22. Principios de la información', 9),
      row(3, 112, 'Suficiente | Permite repetir el análisis'),
    ]);

    const table =
      'Introducción › Tabla 2. Expectativas de comportamientos relacionados con la objetividad individual';
    const figure = 'Introducción › Figura 22. Principios de la información';
    expect(summary(chunks)).toEqual([
      ['Introducción', true, [1, 2]],
      [table, true, [1, 2]],
      [figure, true, [3]],
    ]);
    expect(bodyOf(chunks, 'Introducción')).toBe(
      'Ver la Tabla 2.\nFuente: Función Pública, 2025.\nTexto después de la tabla.\nNivel de criticidad\nMuy baja',
    );
    expect(bodyOf(chunks, table)).toBe(
      'Norma | Ejemplos\nPlanificar | Tiene planes de Mejoramiento\nDocumentar | Papeles de trabajo',
    );
    expect(bodyOf(chunks, figure)).toBe('Suficiente | Permite repetir el análisis');
  });

  it('splits a long section between paragraphs and a long table between rows, repeating its header', () => {
    const paragraph = (letter: string) => `${letter.repeat(999)}.`;
    const cells = (letter: string) => `${letter.repeat(700)} | ${letter.repeat(697)}`;
    const chunks = chunkGuide(document, [
      introduction,
      at(1, 200, paragraph('a')),
      at(1, 248, paragraph('b')),
      at(2, 52, paragraph('c')),
      at(2, 100, paragraph('d')),
      at(2, 200, 'Tabla 3. Recursos', 9),
      row(2, 250, 'Rol | Horas', true),
      row(2, 250, cells('e')),
      row(2, 250, cells('f')),
      row(3, 52, 'Rol | Horas', true),
      row(3, 52, cells('g')),
      row(3, 52, cells('h')),
    ]);

    expect(summary(chunks)).toEqual([
      ['Introducción', true, [1]],
      ['Introducción (2)', true, [2]],
      ['Introducción › Tabla 3. Recursos', true, [2]],
      ['Introducción › Tabla 3. Recursos (2)', true, [3]],
    ]);
    expect(chunks.map((c) => c.body.length).every((n) => n <= 3000)).toBe(true);
    expect(bodyOf(chunks, 'Introducción')).toBe(`${paragraph('a')}\n${paragraph('b')}`);
    expect(bodyOf(chunks, 'Introducción › Tabla 3. Recursos (2)')).toBe(
      `Rol | Horas\n${cells('g')}\n${cells('h')}`,
    );
  });
});
