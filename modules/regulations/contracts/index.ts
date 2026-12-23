import { z } from 'zod';

const regulationsCapabilities = [
  'regulations:access',
  'regulations:source:read',
  'regulations:source:create',
  'regulations:source:retire',
  'regulations:version:ingest',
  'regulations:version:approve',
  'regulations:version:dismiss',
] as const;

// All of them reserved to the operator until F0-17 frees what the head of control needs.
export const regulationsCatalog = {
  module: 'regulations',
  capabilities: regulationsCapabilities,
  operatorOnly: regulationsCapabilities,
} as const;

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

// For Phase 1: what a search answers.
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

// What follows is the operator's: administering the national corpus.
export const ingestionStatusSchema = z.enum(['running', 'created', 'unchanged', 'failed']);
export const ingestionFailureSchema = z.enum([
  'fetch_not_https',
  'fetch_host_not_allowed',
  'fetch_redirect_not_allowed',
  'fetch_http_status',
  'fetch_not_html',
  'fetch_too_large',
  'fetch_timeout',
  'fetch_network',
  'parse_markers_not_found',
  'parse_unknown_entity',
  'parse_no_articles',
  'read_not_a_pdf',
  'read_too_large',
  'read_encrypted',
  'read_too_many_pages',
  'read_no_text',
  'read_timeout',
  'read_unreadable',
  'no_articles_in_scope',
  'no_sections',
  'embedding_unavailable',
  'time_limit_exceeded',
  'interrupted',
  'unexpected',
]);

export const maxGuideFileBytes = 20 * 1024 * 1024;

const sourceCode = z.string().min(1).max(40);
const note = z.string().trim().min(1).max(500);

export const addCorpusSourceRequestSchema = z.object({
  code: sourceCode,
  title: z.string().trim().min(1).max(200),
  kind: corpusSourceKindSchema,
  url: z.url({ protocol: /^https$/ }).max(2000),
  articlePrefixes: z.array(z.string().min(1).max(20)).max(20).optional(),
  compilesInto: sourceCode.optional(),
});
export const addedCorpusSourceSchema = z.object({ code: sourceCode });

export const guideFileQuerySchema = z.object({
  officialVersion: z.string().trim().min(1).max(10),
  fileName: z.string().trim().min(1).max(255),
});
export const requestedIngestionSchema = z.object({ ingestionId: z.uuid() });

export const approveCorpusVersionRequestSchema = z.object({ effectiveFrom: calendarDate, note });
export const approvedCorpusVersionSchema = z.object({
  versionId: z.uuid(),
  sourceCode,
  effectiveFrom: calendarDate,
});
export const dismissCorpusVersionRequestSchema = z.object({ note });
export const dismissedCorpusVersionSchema = z.object({ versionId: z.uuid(), sourceCode });
export const retireCorpusSourceRequestSchema = z.object({ retiredFrom: calendarDate, note });
export const retiredCorpusSourceSchema = z.object({ code: sourceCode, retiredFrom: calendarDate });

const versionDetails = {
  versionId: z.uuid(),
  retrievedAt: z.iso.datetime(),
  publisherUpdatedOn: z.string().optional(),
  officialVersion: z.string().optional(),
  sourceFile: z.string().optional(),
  pageCount: z.number().int().optional(),
  articleCount: z.number().int(),
};

export const corpusSourceOverviewSchema = z.object({
  code: sourceCode,
  title: z.string(),
  kind: corpusSourceKindSchema,
  url: z.string(),
  articlePrefixes: z.array(z.string()),
  compilesInto: sourceCode.optional(),
  state: z.discriminatedUnion('status', [
    z.object({
      status: z.enum(['effective', 'scheduled']),
      versionId: z.uuid(),
      effectiveFrom: calendarDate,
    }),
    z.object({ status: z.literal('retired'), retiredFrom: calendarDate }),
    z.object({ status: z.literal('none') }),
  ]),
  approvals: z.array(
    z.object({
      versionId: z.uuid(),
      effectiveFrom: calendarDate,
      approvedBy: z.string(),
      note: z.string(),
    }),
  ),
  retirements: z.array(
    z.object({ retiredFrom: calendarDate, retiredBy: z.string(), note: z.string() }),
  ),
  candidates: z.array(
    z.object({
      ...versionDetails,
      chunkCount: z.number().int(),
      indexableCount: z.number().int(),
    }),
  ),
  lastIngestion: z
    .object({
      id: z.uuid(),
      status: ingestionStatusSchema,
      failure: ingestionFailureSchema.optional(),
      versionId: z.uuid().optional(),
      startedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().optional(),
    })
    .optional(),
  loadedOfficialVersion: z.string().optional(),
});
export const corpusOverviewSchema = z.object({ sources: z.array(corpusSourceOverviewSchema) });

export const unitChangeSchema = z.enum(['added', 'changed', 'removed', 'same']);
export const comparedUnitSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('article'), article: z.string() }),
  z.object({ kind: z.literal('section'), section: z.enum(['preamble', 'closing']) }),
  z.object({ kind: z.literal('document_section'), path: z.string() }),
]);
export const corpusVersionComparisonSchema = z.object({
  source: z.object({ code: sourceCode, title: z.string(), url: z.string() }),
  version: z.object({
    ...versionDetails,
    status: z.enum(['candidate', 'approved', 'dismissed']),
  }),
  base: z.object({ versionId: z.uuid(), effectiveFrom: calendarDate }).optional(),
  units: z.array(
    z.object({
      unit: comparedUnitSchema,
      change: unitChangeSchema,
      before: z.string().optional(),
      after: z.string().optional(),
    }),
  ),
});

export type AddCorpusSourceRequestDto = z.infer<typeof addCorpusSourceRequestSchema>;
export type ApproveCorpusVersionRequestDto = z.infer<typeof approveCorpusVersionRequestSchema>;
export type DismissCorpusVersionRequestDto = z.infer<typeof dismissCorpusVersionRequestSchema>;
export type RetireCorpusSourceRequestDto = z.infer<typeof retireCorpusSourceRequestSchema>;
export type GuideFileQueryDto = z.infer<typeof guideFileQuerySchema>;
export type CorpusSourceKindDto = z.infer<typeof corpusSourceKindSchema>;
export type CorpusSourceOverviewDto = z.infer<typeof corpusSourceOverviewSchema>;
export type CorpusVersionComparisonDto = z.infer<typeof corpusVersionComparisonSchema>;
export type ComparedUnitDto = z.infer<typeof comparedUnitSchema>;
export type IngestionFailureDto = z.infer<typeof ingestionFailureSchema>;
