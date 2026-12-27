import {
  idempotencyKeyHeader,
  invitedMemberSchema,
  memberStatusChangeSchema,
  teamSchema,
} from '@app/platform/contracts';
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

export const resendInvitation = (userId: string, idempotencyKey: string) =>
  postJson(`${userPath('invitations', userId)}/resend`, invitedMemberSchema, {
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const changeMemberRole = (userId: string, roleId: string) =>
  putJson(`${userPath('members', userId)}/role`, z.undefined(), { body: { roleId } });

export type MemberStatusChange = 'active' | 'disabled';

export const setMemberStatus = (userId: string, status: MemberStatusChange) =>
  putJson(`${userPath('members', userId)}/status`, memberStatusChangeSchema, { body: { status } });

type Member = TeamDto['members'][number];
export type InvitationState = Pick<Member, 'status' | 'expired' | 'emailStatus'>;

// Only what the person can act on: an older invitation without any email says nothing.
const emailStatusLabels: Partial<Record<NonNullable<Member['emailStatus']>, string>> = {
  pending: 'Enviando el correo…',
  sent: 'Correo enviado',
  failed: 'No se pudo enviar el correo',
};

export const emailStatusLabel = ({
  emailStatus,
}: Pick<InvitationState, 'emailStatus'>): string | null =>
  emailStatus === null ? null : (emailStatusLabels[emailStatus] ?? null);

export function memberStateLabel({
  status,
  expired,
}: Pick<InvitationState, 'status' | 'expired'>): string {
  if (status === 'invited') return expired ? 'Invitación vencida' : 'Invitación pendiente';
  return status === 'active' ? 'Activo' : 'Deshabilitado';
}
