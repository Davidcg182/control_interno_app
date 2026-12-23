import { idempotencyKeyHeader } from '@app/platform/contracts';
import {
  type AddCorpusSourceRequestDto,
  addedCorpusSourceSchema,
  type ApproveCorpusVersionRequestDto,
  approvedCorpusVersionSchema,
  corpusOverviewSchema,
  corpusVersionComparisonSchema,
  type DismissCorpusVersionRequestDto,
  dismissedCorpusVersionSchema,
  type GuideFileQueryDto,
  requestedIngestionSchema,
  type RetireCorpusSourceRequestDto,
  retiredCorpusSourceSchema,
} from '@app/regulations/contracts';
import { queryOptions } from '@tanstack/react-query';
import { getJson, postJson, putJson } from './client';

const root = '/api/operator/regulations';
const pollWhileLoadingMs = 5_000;

// Asks again only while something is loading, and never on focus: each call wakes the database.
export const regulationsQueryOptions = queryOptions({
  queryKey: ['regulations'],
  queryFn: () => getJson(root, corpusOverviewSchema),
  refetchOnWindowFocus: false,
  refetchInterval: ({ state }) =>
    state.data?.sources.some((source) => source.lastIngestion?.status === 'running')
      ? pollWhileLoadingMs
      : false,
});

const sourcePath = (code: string) => `${root}/sources/${encodeURIComponent(code)}`;
const versionPath = (versionId: string) => `${root}/versions/${encodeURIComponent(versionId)}`;
const withKey = (key: string) => ({ [idempotencyKeyHeader]: key });

export const versionComparisonQueryOptions = (versionId: string) =>
  queryOptions({
    queryKey: ['regulation-version', versionId],
    queryFn: () => getJson(`${versionPath(versionId)}/comparison`, corpusVersionComparisonSchema),
    refetchOnWindowFocus: false,
  });

export const addSource = (source: AddCorpusSourceRequestDto, idempotencyKey: string) =>
  postJson(`${root}/sources`, addedCorpusSourceSchema, {
    body: source,
    headers: withKey(idempotencyKey),
  });

export const requestIngestion = (code: string, idempotencyKey: string) =>
  postJson(`${sourcePath(code)}/ingestions`, requestedIngestionSchema, {
    headers: withKey(idempotencyKey),
  });

export const uploadGuide = (
  code: string,
  { file, officialVersion }: { file: File; officialVersion: string },
  idempotencyKey: string,
) => {
  const query: GuideFileQueryDto = { officialVersion, fileName: file.name };
  return postJson(
    `${sourcePath(code)}/files?${new URLSearchParams(query).toString()}`,
    requestedIngestionSchema,
    { body: file, headers: withKey(idempotencyKey) },
  );
};

export const retireSource = (
  code: string,
  retirement: RetireCorpusSourceRequestDto,
  idempotencyKey: string,
) =>
  postJson(`${sourcePath(code)}/retirements`, retiredCorpusSourceSchema, {
    body: retirement,
    headers: withKey(idempotencyKey),
  });

export const approveVersion = (versionId: string, approval: ApproveCorpusVersionRequestDto) =>
  putJson(`${versionPath(versionId)}/approval`, approvedCorpusVersionSchema, { body: approval });

export const dismissVersion = (versionId: string, dismissal: DismissCorpusVersionRequestDto) =>
  putJson(`${versionPath(versionId)}/dismissal`, dismissedCorpusVersionSchema, {
    body: dismissal,
  });

const momentFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short' });
export const formatMoment = (moment: string) => momentFormat.format(new Date(moment));
