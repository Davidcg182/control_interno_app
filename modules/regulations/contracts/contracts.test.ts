import { describe, expect, it } from 'vitest';
import { documentStatuses } from '../application/list-entity-documents.ts';
import { noSourceReasonCodes } from '../domain/no-source.ts';
import { corpusSourceKinds } from '../domain/corpus-source.ts';
import { entityDocumentKinds } from '../domain/entity-document.ts';
import { ingestionFailures, ingestionStatuses } from '../domain/regulation-ingestion.ts';
import { unitChanges } from '../domain/version-comparison.ts';
import {
  corpusCitationSchema,
  corpusSearchResultSchema,
  corpusSourceKindSchema,
  documentStatusSchema,
  entityDocumentKindSchema,
  ingestionFailureSchema,
  ingestionStatusSchema,
  noSourceReasonSchema,
  regulationSummarySchema,
  unitChangeSchema,
} from './index.ts';

describe('regulations contracts', () => {
  it('lists the same no-source reasons and source kinds as the domain', () => {
    expect(noSourceReasonSchema.options.map((o) => o.shape.code.value)).toEqual([
      ...noSourceReasonCodes,
    ]);
    expect(corpusSourceKindSchema.options).toEqual([...corpusSourceKinds]);
    expect(entityDocumentKindSchema.options).toEqual([...entityDocumentKinds]);
    expect(documentStatusSchema.options).toEqual([...documentStatuses]);
  });

  it('lists the same ingestion states, failures and changes as the domain', () => {
    expect(ingestionStatusSchema.options).toEqual([...ingestionStatuses]);
    expect(ingestionFailureSchema.options).toEqual([...ingestionFailures]);
    expect(unitChangeSchema.options).toEqual([...unitChanges]);
  });

  it('accepts the citation of an entity document section, with its file instead of a URL', () => {
    const citation = {
      documentCode: 'PR-EM-01',
      documentTitle: 'Procedimiento para las Auditorías Internas',
      versionId: '0190f3c1-0000-7000-8000-000000000001',
      effectiveFrom: '2024-09-09',
      officialVersion: '09',
      sourceFile: 'PR-EM-01.pdf',
      locator: {
        kind: 'document_section',
        path: '5. CONTENIDO › Actividad 8 «Cierre»',
        pages: [8, 9],
      },
      quote: '8. Realizar la Reunión de Cierre…',
      text: 'PR-EM-01 v09, 5. CONTENIDO › Actividad 8 «Cierre», pp. 8-9',
    };

    expect(corpusCitationSchema.parse(citation)).toEqual(citation);
    expect(corpusCitationSchema.safeParse({ ...citation, sourceFile: undefined }).success).toBe(
      false,
    );
    expect(
      noSourceReasonSchema.parse({
        code: 'retired',
        document: 'PR-EM-01',
        retiredFrom: '2027-01-01',
      }),
    ).toMatchObject({ code: 'retired' });
    expect(
      regulationSummarySchema.parse({ code: 'LEY-87-1993', title: 'Ley 87', kind: 'law' }),
    ).toEqual({
      code: 'LEY-87-1993',
      title: 'Ley 87',
      kind: 'law',
    });
  });

  it('accepts the citation of a guide section, with its URL and its file, and a guide summary', () => {
    const citation = {
      documentCode: 'GUIA-AUD-DAFP',
      documentTitle: 'Guía del DAFP para la gestión estratégica de la auditoría interna',
      versionId: '0190f3c1-0000-7000-8000-000000000002',
      effectiveFrom: '2026-07-01',
      officialVersion: '5',
      sourceUrl: 'https://www.funcionpublica.gov.co/eva_/publicaciones',
      sourceFile: 'Guia_Gestion_Estrategica_Auditoria_Interna_V5.pdf',
      locator: { kind: 'document_section', path: 'Capítulo 5 › 5.2.4. Hallazgos', pages: [98] },
      quote: 'Cada hallazgo…',
      text: 'Guía del DAFP para la gestión estratégica de la auditoría interna v5, Capítulo 5 › 5.2.4. Hallazgos, p. 98',
    };

    expect(corpusCitationSchema.parse(citation)).toEqual(citation);
    expect(
      regulationSummarySchema.parse({ code: 'GUIA-AUD-DAFP', title: 'Guía', kind: 'guide' }),
    ).toMatchObject({ kind: 'guide' });
  });

  it('accepts a search answer with its citation, and a no-source answer with its reason', () => {
    const citation = {
      documentCode: 'LEY-87-1993',
      documentTitle: 'Ley 87 de 1993',
      versionId: '0190f3c1-0000-7000-8000-000000000001',
      effectiveFrom: '2026-12-09',
      locator: { kind: 'article', article: '12', literal: 'e' },
      sourceUrl: 'https://cancilleria.gov.co/ley.htm',
      quote: 'e) Velar por el cumplimiento de las leyes;',
      text: 'Ley 87 de 1993, art. 12, lit. e)',
    };
    expect(corpusCitationSchema.parse(citation)).toEqual(citation);
    expect(
      corpusSearchResultSchema.parse({
        outcome: 'no_source',
        reason: { code: 'below_threshold', similarity: 0.71, threshold: 0.75 },
        profileId: 'corpus-gemini2-768',
        asOf: '2026-12-09',
      }).outcome,
    ).toBe('no_source');
    expect(
      corpusSearchResultSchema.safeParse({
        outcome: 'source',
        results: [
          {
            rank: 1,
            chunkId: citation.versionId,
            viaReference: true,
            similarity: 0.8,
            heading: 'h',
            citation,
          },
        ],
        profileId: 'corpus-gemini2-768',
        asOf: '2026-12-09',
      }).success,
    ).toBe(true);
  });
});
