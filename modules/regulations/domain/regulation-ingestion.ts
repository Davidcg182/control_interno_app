import type { ArticlePrefixes } from './article-scope.ts';

export const ingestionStatuses = ['running', 'created', 'unchanged', 'failed'] as const;
export type IngestionStatus = (typeof ingestionStatuses)[number];

// Why an ingestion left no version, as the operator reads it: the step and its reason.
export const ingestionFailures = [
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
] as const;
export type IngestionFailure = (typeof ingestionFailures)[number];

// What a guide brings with it; its PDF is already stored under rawObjectKey.
export interface IngestionFile {
  readonly officialVersion: string;
  readonly sourceFile: string;
  readonly rawObjectKey: string;
}

export interface RegulationIngestion {
  readonly id: string;
  readonly entityId: string;
  readonly sourceId: string;
  readonly status: IngestionStatus;
  readonly failure?: IngestionFailure;
  readonly versionId?: string;
  readonly requestedBy: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly file?: IngestionFile;
  // The scope asked for; without one, the source keeps the scope it has.
  readonly articlePrefixes?: ArticlePrefixes;
  // Of no_articles_in_scope: what the norm does not have.
  readonly missingArticles?: readonly string[];
}

const minute = 60_000;
export const ingestionTimeLimitMs = 10 * minute;
// Longer than the limit, so two live ingestions of one source never spend the quota together.
export const ingestionStaleAfterMs = 15 * minute;

export const isInterrupted = (
  ingestion: Pick<RegulationIngestion, 'status' | 'startedAt'>,
  now: Date,
): boolean =>
  ingestion.status === 'running' &&
  now.getTime() - Date.parse(ingestion.startedAt) >= ingestionStaleAfterMs;
