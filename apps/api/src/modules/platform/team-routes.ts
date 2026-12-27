import type {
  changeMemberRole,
  inviteMember,
  listTeam,
  resendInvitation,
  revokeInvitation,
  setMemberStatus,
} from '@app/platform/application';
import {
  changeMemberRoleRequestSchema,
  invitedMemberSchema,
  inviteMemberRequestSchema,
  memberStatusChangeSchema,
  setMemberStatusRequestSchema,
  teamSchema,
} from '@app/platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  type ClaimIdempotencyKey,
  claimResourceId,
  idempotencyHeaders,
  type UseCase,
} from '../../idempotent-requests.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';
import {
  emailAlreadyRegistered,
  inviteRateLimit,
  warnOfOpenAccount,
} from './invitation-requests.ts';

export interface TeamRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  listTeam: UseCase<typeof listTeam>;
  inviteMember: UseCase<typeof inviteMember>;
  resendInvitation: UseCase<typeof resendInvitation>;
  revokeInvitation: UseCase<typeof revokeInvitation>;
  changeMemberRole: UseCase<typeof changeMemberRole>;
  setMemberStatus: UseCase<typeof setMemberStatus>;
}

const problems = {
  forbidden: [403, 'You are not allowed to do this'],
  cannot_grant_role: [403, 'That role holds permissions you do not have'],
  not_found: [404, 'No such user or invitation'],
  unknown_role: [404, 'No such role'],
  last_admin_required: [409, 'The entity needs at least one active head of control'],
  admin_limit_reached: [409, 'The entity has at most two heads of control'],
  resend_too_soon: [429, 'Wait a minute before sending this invitation again'],
  empty_display_name: [400, 'The name is required'],
  invalid_email: [400, 'The email is not valid'],
} as const;

// unknown_role and not_found share the public code: both are "nothing here for you".
function problemOf(error: keyof typeof problems): ProblemError {
  const [status, detail] = problems[error];
  if (status === 400) return new ProblemError(status, 'validation_failed', detail);
  return new ProblemError(status, error === 'unknown_role' ? 'not_found' : error, detail);
}

const userParams = z.object({ userId: z.uuid() });

export const teamRoutes: FastifyPluginAsyncZod<{ team: TeamRouteUseCases }> = (app, { team }) => {
  app.get(
    '/api/team',
    {
      preValidation: app.requireCapability('platform:user:read'),
      schema: { response: { 200: teamSchema } },
    },
    async (request) => {
      const listed = await team.listTeam({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return {
        members: listed.value.members.map((member) => ({
          ...member,
          invitationExpiresAt: member.invitationExpiresAt?.toISOString() ?? null,
        })),
        roles: listed.value.roles,
      };
    },
  );

  app.post(
    '/api/team/invitations',
    {
      config: { rateLimit: inviteRateLimit },
      preValidation: app.requireCapability('platform:user:invite'),
      schema: {
        headers: idempotencyHeaders,
        body: inviteMemberRequestSchema,
        response: { 201: invitedMemberSchema },
      },
    },
    async (request, reply) => {
      const userId = await claimResourceId(
        team.claimIdempotencyKey,
        request,
        'platform:user:invite',
        request.body,
      );
      const invited = await team.inviteMember({
        actor: actorOf(request),
        userId,
        ...request.body,
        correlationId: request.id,
      });
      if (invited.ok) return reply.code(201).send(invited.value);
      if (invited.error === 'email_already_registered') {
        throw emailAlreadyRegistered(invited.registeredSince);
      }
      throw problemOf(invited.error);
    },
  );

  app.post(
    '/api/team/invitations/:userId/resend',
    {
      config: { rateLimit: inviteRateLimit },
      preValidation: app.requireCapability('platform:user:invite'),
      schema: {
        params: userParams,
        headers: idempotencyHeaders,
        response: { 201: invitedMemberSchema },
      },
    },
    async (request, reply) => {
      const { userId } = request.params;
      const deliveryId = await claimResourceId(
        team.claimIdempotencyKey,
        request,
        'platform:invitation:resend',
        { userId },
      );
      const resent = await team.resendInvitation({
        actor: actorOf(request),
        userId,
        deliveryId,
        correlationId: request.id,
      });
      if (!resent.ok) throw problemOf(resent.error);
      return reply.code(201).send(resent.value);
    },
  );

  app.delete(
    '/api/team/invitations/:userId',
    {
      preValidation: app.requireCapability('platform:user:invite'),
      schema: { params: userParams },
    },
    async (request, reply) => {
      const revoked = await team.revokeInvitation({
        actor: actorOf(request),
        userId: request.params.userId,
        correlationId: request.id,
      });
      if (!revoked.ok) throw problemOf(revoked.error);
      warnOfOpenAccount(request, request.params.userId, revoked.value.account);
      return reply.code(204).send();
    },
  );

  app.put(
    '/api/team/members/:userId/role',
    {
      preValidation: app.requireCapability('platform:role:assign'),
      schema: { params: userParams, body: changeMemberRoleRequestSchema },
    },
    async (request, reply) => {
      const changed = await team.changeMemberRole({
        actor: actorOf(request),
        userId: request.params.userId,
        roleId: request.body.roleId,
        correlationId: request.id,
      });
      if (!changed.ok) throw problemOf(changed.error);
      return reply.code(204).send();
    },
  );

  app.put(
    '/api/team/members/:userId/status',
    {
      preValidation: app.requireCapability('platform:user:disable'),
      schema: {
        params: userParams,
        body: setMemberStatusRequestSchema,
        response: { 200: memberStatusChangeSchema },
      },
    },
    async (request) => {
      const changed = await team.setMemberStatus({
        actor: actorOf(request),
        userId: request.params.userId,
        status: request.body.status,
        correlationId: request.id,
      });
      if (!changed.ok) throw problemOf(changed.error);
      return changed.value;
    },
  );

  return Promise.resolve();
};
