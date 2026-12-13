import { describe, expect, it } from 'vitest';
import { documentName, formatCitation } from './citation.ts';

const section = (path: string, pages: number[]) =>
  formatCitation({
    documentCode: 'PR-EM-01',
    documentTitle: 'Procedimiento para las Auditorías Internas',
    officialVersion: '09',
    locator: { kind: 'document_section', path, pages },
  });

describe('formatCitation of an entity document section', () => {
  it('cites the code, the official version, the section path and its pages', () => {
    expect(section('5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»', [8])).toBe(
      'PR-EM-01 v09, 5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre», p. 8',
    );
    expect(section('1. OBJETIVO', [8, 9])).toBe('PR-EM-01 v09, 1. OBJETIVO, pp. 8-9');
    expect(section('4. DEFINICIONES', [1, 2, 3, 5])).toBe(
      'PR-EM-01 v09, 4. DEFINICIONES, pp. 1-3, 5',
    );
  });

  it('names an entity code as it is, and a national code in words', () => {
    expect(documentName('PR-EM-01')).toBe('PR-EM-01');
    expect(documentName('EST-AUD-INT')).toBe('EST-AUD-INT');
    expect(documentName('LEY-87-1993')).toBe('Ley 87 de 1993');
  });
});

describe('formatCitation of a section of a national guide', () => {
  it('cites the title, the official version, the section path and its pages', () => {
    expect(
      formatCitation({
        documentCode: 'GUIA-AUD-DAFP',
        documentTitle: 'Guía del DAFP para la gestión estratégica de la auditoría interna',
        officialVersion: '5',
        sourceUrl: 'https://www.funcionpublica.gov.co/eva_/publicaciones',
        locator: {
          kind: 'document_section',
          path: 'Capítulo 5. Dominio V › 5.2.4. Análisis de los hallazgos',
          pages: [98, 99],
        },
      }),
    ).toBe(
      'Guía del DAFP para la gestión estratégica de la auditoría interna v5, Capítulo 5. Dominio V › 5.2.4. Análisis de los hallazgos, pp. 98-99',
    );
  });

  it('names the Guide in words, also before its code is known', () => {
    expect(documentName('GUIA-AUD-DAFP')).toBe('Guía del DAFP');
    expect(documentName('GUIA')).toBe('Guía del DAFP');
  });
});
