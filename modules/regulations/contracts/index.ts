import { z } from 'zod';

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const corpusSourceKindSchema = z.enum(['law', 'decree', 'guide']);
export const entityDocumentKindSchema = z.enum(['procedure', 'statute']);

// A national norm (LEY-87-1993, LEY-87 as read from a query) or an entity document (PR-EM-01).
const documentCode = z.string().regex(/^[A-Z]{2,5}(-[A-Z0-9]{1,6}){1,3}$/);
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
  z.object({
    kind: z.literal('document_section'),
    path: z.string().min(1),
    pages: z.array(z.number().int().positive()).min(1),
  }),
]);

// A national norm cites its URL; an entity document its file and the version printed on it.
export const corpusCitationSchema = z
  .object({
    documentCode,
    documentTitle: z.string(),
    versionId: z.uuid(),
    effectiveFrom: calendarDate,
    officialVersion: z.string().optional(),
    locator: locatorSchema,
    sourceUrl: z.url().optional(),
    sourceFile: z.string().optional(),
    quote: z.string(),
    text: z.string(),
  })
  .refine((c) => c.sourceUrl !== undefined || c.sourceFile !== undefined, {
    error: 'a citation names its source URL or file',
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
  z.object({ code: z.literal('missing_section'), document: documentCode, section: z.string() }),
  z.object({ code: z.literal('retired'), document: documentCode, retiredFrom: calendarDate }),
  z.object({ code: z.literal('outside_selection'), document: documentCode }),
  z.object({ code: z.literal('none_selected') }),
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

// For Phase 1 and the operator route of F0-18: what a search answers.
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

// A national norm an audit may choose (listAvailableRegulations).
export const regulationSummarySchema = z.object({
  code: documentCode,
  title: z.string(),
  kind: corpusSourceKindSchema,
});

export type RegulationSummaryDto = z.infer<typeof regulationSummarySchema>;
export type CorpusCitationDto = z.infer<typeof corpusCitationSchema>;
export type NoSourceReasonDto = z.infer<typeof noSourceReasonSchema>;
export type CorpusSearchResultDto = z.infer<typeof corpusSearchResultSchema>;
