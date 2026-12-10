import { describe, expect, it } from 'vitest';
import { noSourceReasonCodes } from '../domain/no-source.ts';
import { corpusSourceKinds } from '../domain/corpus-source.ts';
import {
  corpusCitationSchema,
  corpusSearchResultSchema,
  corpusSourceKindSchema,
  noSourceReasonSchema,
} from './index.ts';

describe('regulations contracts', () => {
  it('lists the same no-source reasons and source kinds as the domain', () => {
    expect(noSourceReasonSchema.options.map((o) => o.shape.code.value)).toEqual([
      ...noSourceReasonCodes,
    ]);
    expect(corpusSourceKindSchema.options).toEqual([...corpusSourceKinds]);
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
