import { createHash } from 'node:crypto';
import type {
  changeMemberRole,
  claimIdempotencyKey,
  inviteMember,
  listTeam,
  resendInvitation,
  revokeInvitation,
  setMemberStatus,
} from '@app/platform/application';
import {
  changeMemberRoleRequestSchema,
  idempotencyKeyHeader,
  invitedMemberSchema,
  inviteMemberRequestSchema,
  setMemberStatusRequestSchema,
  teamSchema,
} from '@app/platform/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface TeamRouteUseCases {
  claimIdempotencyKey: UseCase<typeof claimIdempotencyKey>;
  listTeam: UseCase<typeof listTeam>;
  inviteMember: UseCase<typeof inviteMember>;
  resendInvitation: UseCase<typeof resendInvitation>;
  revokeInvitation: UseCase<typeof revokeInvitation>;
  changeMemberRole: UseCase<typeof changeMemberRole>;
  setMemberStatus: UseCase<typeof setMemberStatus>;
}

const inviteRateLimit = { max: 10, timeWindow: '1 minute' };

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
const idempotencyHeaders = z.looseObject({ [idempotencyKeyHeader]: z.uuid() });

export const teamRoutes: FastifyPluginAsyncZod<{ team: TeamRouteUseCases }> = (app, { team }) => {
  // The id a retry of the same request reuses, so it sends no second email.
  const claimResourceId = async (request: FastifyRequest, operation: string, input: unknown) => {
    const actor = actorOf(request);
    const claimed = await team.claimIdempotencyKey({
      entityId: actor.entityId,
      userId: actor.userId,
      key: idempotencyHeaders.parse(request.headers)[idempotencyKeyHeader],
      operation,
      requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    });
    if (claimed.ok) return claimed.value.resourceId;
    throw new ProblemError(
      422,
      'idempotency_key_reused',
      'This Idempotency-Key was already used for another request',
    );
  };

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
      const userId = await claimResourceId(request, 'platform:user:invite', request.body);
      const invited = await team.inviteMember({
        actor: actorOf(request),
        userId,
        ...request.body,
        correlationId: request.id,
      });
      if (invited.ok) return reply.code(201).send(invited.value);
      // Declared exception to D0-6: the holder exists elsewhere, but the entity is never named.
      if (invited.error === 'email_already_registered') {
        throw new ProblemError(409, invited.error, 'This email is already registered', {
          registeredSince: invited.registeredSince.toISOString(),
        });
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
      const deliveryId = await claimResourceId(request, 'platform:invitation:resend', { userId });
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
      schema: { params: userParams, body: setMemberStatusRequestSchema },
    },
    async (request, reply) => {
      const changed = await team.setMemberStatus({
        actor: actorOf(request),
        userId: request.params.userId,
        status: request.body.status,
        correlationId: request.id,
      });
      if (!changed.ok) throw problemOf(changed.error);
      return reply.code(204).send();
    },
  );

  return Promise.resolve();
};
