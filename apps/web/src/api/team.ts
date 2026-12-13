import { idempotencyKeyHeader, invitedMemberSchema, teamSchema } from '@app/platform/contracts';
import type { InviteMemberRequestDto, TeamDto } from '@app/platform/contracts';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { deleteResource, getJson, postJson, putJson } from './client';

// No focus refetch: every call wakes the database, which scales to zero.
export const teamQueryOptions = queryOptions({
  queryKey: ['team'],
  queryFn: () => getJson('/api/team', teamSchema),
  refetchOnWindowFocus: false,
});

export const inviteMember = (invitation: InviteMemberRequestDto, idempotencyKey: string) =>
  postJson('/api/team/invitations', invitedMemberSchema, {
    body: invitation,
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

const userPath = (base: 'invitations' | 'members', userId: string) =>
  `/api/team/${base}/${encodeURIComponent(userId)}`;

export const revokeInvitation = (userId: string) => deleteResource(userPath('invitations', userId));

export const changeMemberRole = (userId: string, roleId: string) =>
  putJson(`${userPath('members', userId)}/role`, z.undefined(), { body: { roleId } });

export const setMemberStatus = (userId: string, status: 'active' | 'disabled') =>
  putJson(`${userPath('members', userId)}/status`, z.undefined(), { body: { status } });

export function memberStateLabel({ status, expired }: TeamDto['members'][number]): string {
  if (status === 'invited') return expired ? 'Invitación vencida' : 'Invitación pendiente';
  return status === 'active' ? 'Activo' : 'Deshabilitado';
}
