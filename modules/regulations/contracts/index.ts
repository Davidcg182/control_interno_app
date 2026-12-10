import { z } from 'zod';

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const corpusSourceKindSchema = z.enum(['law', 'decree']);

const documentCode = z.string().regex(/^[A-Z]{3}-\d{1,5}(-\d{4})?$/);
const calendarDate = z.iso.date();

export const locatorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('article'),
    article: z.string(),
    literal: z.string().optional(),
    numeral: z.string().optional(),
    compiledArticle: z.string().optional(),
    compiledIn: z.string().optional(),
  }),
  z.object({ kind: z.literal('section'), section: z.enum(['preamble', 'closing']) }),
]);

export const corpusCitationSchema = z.object({
  documentCode,
  documentTitle: z.string(),
  versionId: z.uuid(),
  effectiveFrom: calendarDate,
  locator: locatorSchema,
  sourceUrl: z.url(),
  quote: z.string(),
  text: z.string(),
});

export const noSourceReasonSchema = z.discriminatedUnion('code', [
  z.object({ code: z.literal('missing_document'), document: documentCode }),
  z.object({
    code: z.literal('missing_article'),
    document: documentCode.optional(),
    article: z.string(),
  }),
  z.object({
    code: z.literal('missing_literal'),
    document: documentCode.optional(),
    article: z.string(),
    literal: z.string(),
  }),
  z.object({
    code: z.literal('missing_numeral'),
    document: documentCode.optional(),
    article: z.string(),
    numeral: z.string(),
  }),
  z.object({ code: z.literal('below_threshold'), similarity: z.number(), threshold: z.number() }),
  z.object({ code: z.literal('empty') }),
]);

export const corpusSearchHitSchema = z.object({
  rank: z.number().int().positive(),
  chunkId: z.uuid(),
  viaReference: z.boolean(),
  similarity: z.number(),
  heading: z.string(),
  citation: corpusCitationSchema,
});

// For Phase 1 and the operator route of F0-12: what a search answers.
export const corpusSearchResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('source'),
    results: z.array(corpusSearchHitSchema),
    profileId: z.string(),
    asOf: calendarDate,
  }),
  z.object({
    outcome: z.literal('no_source'),
    reason: noSourceReasonSchema,
    profileId: z.string(),
    asOf: calendarDate,
  }),
]);

export type CorpusCitationDto = z.infer<typeof corpusCitationSchema>;
export type NoSourceReasonDto = z.infer<typeof noSourceReasonSchema>;
export type CorpusSearchResultDto = z.infer<typeof corpusSearchResultSchema>;
