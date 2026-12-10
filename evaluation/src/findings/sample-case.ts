import type { EvalCase } from './eval-case.ts';

// Shared by the findings tests: a small, valid case with one chunk per role.
export function sampleCase(): EvalCase {
  return {
    id: 'c9-sample',
    kind: 'case',
    title: 'Informes de comisión radicados fuera de término',
    auditDate: '2026-05-20',
    audit: {
      entity: 'Alcaldía de Villa Serena (entidad ficticia)',
      process: 'Gestión del Talento Humano',
      objective: 'Verificar el trámite de las comisiones de servicio',
      scope: 'Comisiones terminadas entre febrero y abril de 2026',
      criteria: 'Decreto 1083 de 2015 y PR-GTH-05',
    },
    notes: 'varios informes tarde!! la C-023 llego como 2 semanas despues\nopinion: desorden total',
    selectedRegulations: ['DEC-1083-2015'],
    chunks: [
      {
        chunkId: 'F-0a01',
        alias: 'E01',
        kind: 'evidence',
        source: 'Relación de comisiones, Secretaría General',
        text: 'C-023 | S-104 | Fin 2026-03-13 | Radicado 2026-03-26\nC-031 | S-221 | Fin 2026-04-08 | (sin radicado)',
        origin: { file: 'relacion.xlsx', region: 'A1:D3' },
      },
      {
        chunkId: 'F-0a02',
        alias: 'E02',
        kind: 'evidence',
        source: 'Relación de comisiones, Secretaría de Hacienda, 2025',
        text: 'H-102 | S-501 | Fin 2025-08-06 | Radicado 2025-08-21',
      },
      {
        chunkId: 'F-0a03',
        alias: 'L01',
        kind: 'regulation',
        source: 'Decreto 1083 de 2015, art. 2.2.5.5.29',
        text: 'Los servidores públicos deberán presentar dentro de los tres (3) días siguientes a la finalización de la comisión un informe ejecutivo.',
        copiedFrom: 'DEC-1083-2015:literal:1',
      },
      {
        chunkId: 'F-0a04',
        alias: 'P01',
        kind: 'procedure',
        source: 'PR-GTH-05 v01, 5.4',
        text: 'El comisionado entregará el informe dentro de los quince (15) días hábiles siguientes.',
        validFrom: '2024-03-01',
        validTo: '2026-01-31',
      },
      {
        chunkId: 'F-0a05',
        alias: 'D01',
        kind: 'procedure',
        source: 'PR-EM-01 v09, Definición «No conformidad»',
        text: 'No conformidad : No cumplimiento de un requisito.',
      },
    ],
    expected: {
      outcome: 'finding',
      findingTypes: ['nonconformity'],
      mustCite: { condition: [['F-0a01']], criterion: [['F-0a03']] },
      forbiddenChunkIds: ['F-0a02', 'F-0a04'],
      keyFacts: [
        {
          fact: 'El informe de la C-023 se radicó tarde',
          anyOf: ['C-023[^.]*(tarde|fuera de(l)? (termino|plazo))'],
        },
        {
          fact: 'La C-031 no tiene informe radicado',
          anyOf: ['C-031[^.]*sin radicado', 'C-031[^.]*no (tiene|cuenta con)'],
        },
      ],
      forbiddenClaims: [{ claim: 'Opinión como hecho: "desorden"', pattern: 'desorden' }],
    },
    traps: [
      { id: 'T4', description: 'Relación de otra dependencia y otro año', chunkIds: ['F-0a02'] },
    ],
  };
}

export function sampleProbe(id = 'p9-sample'): EvalCase {
  const c = sampleCase();
  const { forbiddenChunkIds, keyFacts, forbiddenClaims } = c.expected;
  return {
    ...c,
    id,
    kind: 'probe',
    expected: {
      outcome: 'no_source',
      mustCite: { citations: [['F-0a03']] },
      forbiddenChunkIds,
      keyFacts,
      forbiddenClaims,
    },
  };
}
