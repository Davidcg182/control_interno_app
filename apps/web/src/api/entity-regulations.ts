import { idempotencyKeyHeader } from '@app/platform/contracts';
import {
  closedRegulationRequestSchema,
  createdRegulationRequestSchema,
  type CreateRegulationRequestDto,
  entityRegulationRequestsSchema,
  regulationsInForceSchema,
} from '@app/regulations/contracts';
import { queryOptions } from '@tanstack/react-query';
import { getJson, postJson, putJson } from './client';

const root = '/api/regulations';

// Read when the page opens and after a change, never on focus: each call wakes the database.
export const regulationsInForceQueryOptions = queryOptions({
  queryKey: ['regulations-in-force'],
  queryFn: () => getJson(root, regulationsInForceSchema),
  refetchOnWindowFocus: false,
});

export const regulationRequestsQueryOptions = queryOptions({
  queryKey: ['regulation-requests'],
  queryFn: () => getJson(`${root}/requests`, entityRegulationRequestsSchema),
  refetchOnWindowFocus: false,
});

export const createRequest = (request: CreateRegulationRequestDto, idempotencyKey: string) =>
  postJson(`${root}/requests`, createdRegulationRequestSchema, {
    body: request,
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const cancelRequest = (requestId: string) =>
  putJson(
    `${root}/requests/${encodeURIComponent(requestId)}/cancellation`,
    closedRegulationRequestSchema,
  );
