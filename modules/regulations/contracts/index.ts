import { z } from 'zod';

// They change or read across what every entity shares, so they only count for the operator.
const operatorCapabilities = [
  'regulations:source:read',
  'regulations:source:create',
  'regulations:source:retire',
  'regulations:source:reactivate',
  'regulations:version:ingest',
  'regulations:version:approve',
  'regulations:version:dismiss',
  'regulations:request:resolve',
] as const;

export const regulationsCatalog = {
  module: 'regulations',
  capabilities: [
    'regulations:access',
    'regulations:request:create',
    'regulations:request:read',
    'regulations:document:read',
    'regulations:document:register',
    'regulations:document:retire',
    'regulations:document:annul',
    ...operatorCapabilities,
  ],
  operatorOnly: operatorCapabilities,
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
  'read_busy',
  'read_timeout',
  'read_unreadable',
  'no_articles_in_scope',
  'no_sections',
  'embedding_unavailable',
  'embedding_quota_exhausted',
  'time_limit_exceeded',
  'interrupted',
  'unexpected',
]);

export const maxGuideFileBytes = 20 * 1024 * 1024;

const sourceCode = z.string().min(1).max(40);
// Titles, chapters or single articles; none is the whole norm.
const articlePrefixes = z.array(z.string().min(1).max(20)).max(20);
const articleNumbers = z.array(z.string()).readonly();
const note = z.string().trim().min(1).max(500);

export const addCorpusSourceRequestSchema = z.object({
  code: sourceCode,
  title: z.string().trim().min(1).max(200),
  kind: corpusSourceKindSchema,
  url: z.url({ protocol: /^https$/ }).max(2000),
  articlePrefixes: articlePrefixes.optional(),
  compilesInto: sourceCode.optional(),
});
export const addedCorpusSourceSchema = z.object({ code: sourceCode });

export const guideFileQuerySchema = z.object({
  officialVersion: z.string().trim().min(1).max(10),
  fileName: z.string().trim().min(1).max(255),
});
// Without a body, the source keeps the articles it has.
export const ingestionRequestSchema = z.object({ articlePrefixes }).nullish();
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
export const reactivateCorpusSourceRequestSchema = z.object({ effectiveFrom: calendarDate, note });
export const reactivatedCorpusSourceSchema = z.object({
  code: sourceCode,
  effectiveFrom: calendarDate,
});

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
  articlePrefixes: articleNumbers,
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
      missingArticles: articleNumbers.optional(),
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
    articlePrefixes: articleNumbers,
    status: z.enum(['candidate', 'approved', 'dismissed']),
  }),
  base: z
    .object({
      versionId: z.uuid(),
      effectiveFrom: calendarDate,
      articlePrefixes: articleNumbers,
    })
    .optional(),
  units: z.array(
    z.object({
      unit: comparedUnitSchema,
      change: unitChangeSchema,
      before: z.string().optional(),
      after: z.string().optional(),
    }),
  ),
});

// What the head of control sees: no name of who approved or answered.
export const regulationInForceSchema = z.object({
  code: sourceCode,
  title: z.string(),
  kind: corpusSourceKindSchema,
  url: z.string(),
  articlePrefixes: articleNumbers,
  effectiveFrom: calendarDate,
  officialVersion: z.string().optional(),
});
export const regulationsInForceSchema = z.object({
  regulations: z.array(regulationInForceSchema),
});

export const createRegulationRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('include'),
    norm: z.string().trim().min(1).max(200),
    articlePrefixes: articlePrefixes.optional(),
    reason: note,
  }),
  z.object({
    kind: z.literal('change'),
    code: sourceCode,
    articlePrefixes: articlePrefixes.optional(),
    reason: note,
  }),
  z.object({ kind: z.literal('remove'), code: sourceCode, reason: note }),
]);
export const createdRegulationRequestSchema = z.object({ requestId: z.uuid() });

const requestDetails = {
  id: z.uuid(),
  kind: z.enum(['include', 'change', 'remove']),
  norm: z.string(),
  sourceCode: sourceCode.optional(),
  articlePrefixes: articleNumbers,
  reason: z.string(),
  requestedAt: z.iso.datetime(),
};
export const entityRegulationRequestSchema = z.object({
  ...requestDetails,
  status: z.enum(['pending', 'fulfilled', 'rejected', 'cancelled']),
  closedAt: z.iso.datetime().optional(),
  response: z.string().optional(),
});
export const entityRegulationRequestsSchema = z.object({
  requests: z.array(entityRegulationRequestSchema),
});
export const pendingRegulationRequestSchema = z.object({
  ...requestDetails,
  entityId: z.uuid(),
  entityName: z.string(),
});
export const pendingRegulationRequestsSchema = z.object({
  requests: z.array(pendingRegulationRequestSchema),
});
export const resolveRegulationRequestSchema = z.object({
  outcome: z.enum(['fulfilled', 'rejected']),
  response: note,
});
export const closedRegulationRequestSchema = z.object({
  requestId: z.uuid(),
  status: z.enum(['fulfilled', 'rejected', 'cancelled']),
});

export type RegulationInForceDto = z.infer<typeof regulationInForceSchema>;
export type CreateRegulationRequestDto = z.infer<typeof createRegulationRequestSchema>;
export type EntityRegulationRequestDto = z.infer<typeof entityRegulationRequestSchema>;
export type PendingRegulationRequestDto = z.infer<typeof pendingRegulationRequestSchema>;
export type ResolveRegulationRequestDto = z.infer<typeof resolveRegulationRequestSchema>;
export type ReactivateCorpusSourceRequestDto = z.infer<typeof reactivateCorpusSourceRequestSchema>;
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

// What follows is each entity's own: the documents its heads of control register.
export const maxEntityDocumentBytes = 20 * 1024 * 1024;

export const registerEntityDocumentQuerySchema = z.object({
  code: sourceCode,
  title: z.string().trim().min(3).max(200),
  kind: entityDocumentKindSchema,
  officialVersion: z.string().trim().min(1).max(10),
  effectiveFrom: calendarDate,
  note,
  fileName: z.string().trim().min(1).max(255),
});
export const registeredEntityDocumentSchema = z.object({
  // unchanged: the text is the one that already governs.
  status: z.enum(['created', 'unchanged']),
  versionId: z.uuid(),
  pageCount: z.number().int(),
  sectionCount: z.number().int(),
});
// Repeats the domain's values on purpose, like the enums above.
export const documentReadFailureSchema = z.enum([
  'not_a_pdf',
  'encrypted',
  'no_text',
  'too_large',
  'too_many_pages',
  'timeout',
  'unreadable',
]);

export const retireEntityDocumentRequestSchema = z.object({ retiredFrom: calendarDate, note });
export const retiredEntityDocumentSchema = z.object({
  retirementId: z.uuid(),
  code: sourceCode,
  retiredFrom: calendarDate,
});
export const annulEntityDocumentEventRequestSchema = z.object({ note });
export const annulledEntityDocumentEventSchema = z.object({ code: sourceCode });

export const documentStatusSchema = z.enum(['effective', 'scheduled', 'retired', 'none']);

const documentEvent = {
  id: z.uuid(),
  date: calendarDate,
  signedBy: z.string(),
  note: z.string(),
  annullable: z.boolean(),
  annulment: z.object({ annulledBy: z.string(), note: z.string() }).nullable(),
};
export const documentEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('version'),
    ...documentEvent,
    officialVersion: z.string(),
    sourceFile: z.string(),
    pageCount: z.number().int(),
    sectionCount: z.number().int(),
    effective: z.boolean(),
  }),
  z.object({ type: z.literal('retirement'), ...documentEvent }),
]);
export const entityDocumentSchema = z.object({
  code: sourceCode,
  title: z.string(),
  kind: entityDocumentKindSchema,
  status: documentStatusSchema,
  retirable: z.boolean(),
  // The newest date first.
  events: z.array(documentEventSchema),
});
export const entityDocumentListSchema = z.object({ documents: z.array(entityDocumentSchema) });

export type EntityDocumentKindDto = z.infer<typeof entityDocumentKindSchema>;
export type EntityDocumentDto = z.infer<typeof entityDocumentSchema>;
export type DocumentEventDto = z.infer<typeof documentEventSchema>;
export type DocumentStatusDto = z.infer<typeof documentStatusSchema>;
export type DocumentReadFailureDto = z.infer<typeof documentReadFailureSchema>;
export type RegisterEntityDocumentQueryDto = z.infer<typeof registerEntityDocumentQuerySchema>;
export type RegisteredEntityDocumentDto = z.infer<typeof registeredEntityDocumentSchema>;
export type RetireEntityDocumentRequestDto = z.infer<typeof retireEntityDocumentRequestSchema>;
export type AnnulEntityDocumentEventRequestDto = z.infer<
  typeof annulEntityDocumentEventRequestSchema
>;
