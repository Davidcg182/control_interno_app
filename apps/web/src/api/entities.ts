import type { InviteEntityRequestDto, InviteHeadRequestDto } from '@app/platform/contracts';
import {
  entityListSchema,
  idempotencyKeyHeader,
  invitedEntitySchema,
  invitedMemberSchema,
} from '@app/platform/contracts';
import { queryOptions } from '@tanstack/react-query';
import { deleteResource, getJson, postJson } from './client';

const entitiesPath = '/api/operator/entities';

// No focus refetch: every call wakes the database, which scales to zero.
export const entitiesQueryOptions = queryOptions({
  queryKey: ['entities'],
  queryFn: () => getJson(entitiesPath, entityListSchema),
  refetchOnWindowFocus: false,
});

const headsPath = (entityId: string) => `${entitiesPath}/${encodeURIComponent(entityId)}/heads`;
const headPath = (entityId: string, userId: string) =>
  `${headsPath(entityId)}/${encodeURIComponent(userId)}`;

export const inviteEntity = (invitation: InviteEntityRequestDto, idempotencyKey: string) =>
  postJson(entitiesPath, invitedEntitySchema, {
    body: invitation,
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const inviteHead = (
  entityId: string,
  invitation: InviteHeadRequestDto,
  idempotencyKey: string,
) =>
  postJson(headsPath(entityId), invitedEntitySchema, {
    body: invitation,
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const resendHeadInvitation = (entityId: string, userId: string, idempotencyKey: string) =>
  postJson(`${headPath(entityId, userId)}/resend`, invitedMemberSchema, {
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const revokeHeadInvitation = (entityId: string, userId: string) =>
  deleteResource(headPath(entityId, userId));
