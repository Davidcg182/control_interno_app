import type {
  inviteHead,
  inviteTenant,
  listEntities,
  resendHeadInvitation,
  revokeHeadInvitation,
  setEntityStatus,
} from '@app/platform/application';
import {
  entityListSchema,
  entityStatusChangeSchema,
  invitedEntitySchema,
  invitedMemberSchema,
  inviteEntityRequestSchema,
  inviteHeadRequestSchema,
  setEntityStatusRequestSchema,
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

export interface OperatorRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  listEntities: UseCase<typeof listEntities>;
  inviteTenant: UseCase<typeof inviteTenant>;
  inviteHead: UseCase<typeof inviteHead>;
  resendHeadInvitation: UseCase<typeof resendHeadInvitation>;
  revokeHeadInvitation: UseCase<typeof revokeHeadInvitation>;
  setEntityStatus: UseCase<typeof setEntityStatus>;
}

// unknown_entity and not_found answer the same, so the internal entity looks like any missing one.
const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  unknown_entity: [404, 'not_found', 'No such entity or invitation'],
  not_found: [404, 'not_found', 'No such entity or invitation'],
  entity_deactivated: [409, 'entity_deactivated', 'The entity is deactivated'],
  admin_limit_reached: [409, 'admin_limit_reached', 'The entity has at most two heads of control'],
  resend_too_soon: [429, 'resend_too_soon', 'Wait a minute before sending this invitation again'],
  empty_name: [400, 'validation_failed', 'The entity name is required'],
  empty_display_name: [400, 'validation_failed', 'The name is required'],
  invalid_email: [400, 'validation_failed', 'The email is not valid'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const statusRateLimit = { max: 10, timeWindow: '1 minute' };

const entityParams = z.object({ entityId: z.uuid() });
const headParams = entityParams.extend({ userId: z.uuid() });

export const operatorRoutes: FastifyPluginAsyncZod<{ operator: OperatorRouteUseCases }> = (
  app,
  { operator },
) => {
  app.get(
    '/api/operator/entities',
    {
      preValidation: app.requireCapability('operator:entity:read'),
      schema: { response: { 200: entityListSchema } },
    },
    async (request) => {
      const listed = await operator.listEntities({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return {
        entities: listed.value.map((entity) => ({
          ...entity,
          createdAt: entity.createdAt.toISOString(),
          deactivation: entity.deactivation && {
            ...entity.deactivation,
            at: entity.deactivation.at.toISOString(),
          },
          heads: entity.heads.map((head) => ({
            ...head,
            invitationExpiresAt: head.invitationExpiresAt?.toISOString() ?? null,
          })),
        })),
      };
    },
  );

  app.post(
    '/api/operator/entities',
    {
      config: { rateLimit: inviteRateLimit },
      preValidation: app.requireCapability('operator:entity:invite'),
      schema: {
        headers: idempotencyHeaders,
        body: inviteEntityRequestSchema,
        response: { 201: invitedEntitySchema },
      },
    },
    async (request, reply) => {
      const { body } = request;
      const entityId = await claimResourceId(
        operator.claimIdempotencyKey,
        request,
        'operator:entity:invite',
        body,
      );
      const invited = await operator.inviteTenant({
        actor: actorOf(request),
        entityId,
        ...body,
        correlationId: request.id,
      });
      if (invited.ok) return reply.code(201).send(invited.value);
      if (invited.error === 'email_already_registered') {
        throw emailAlreadyRegistered(invited.registeredSince);
      }
      throw problemOf(invited.error);
    },
  );

  // Without an idempotency key: it sets a state, so repeating it changes nothing.
  app.put(
    '/api/operator/entities/:entityId/status',
    {
      config: { rateLimit: statusRateLimit },
      preValidation: app.requireCapability('operator:entity:deactivate'),
      schema: {
        params: entityParams,
        body: setEntityStatusRequestSchema,
        response: { 200: entityStatusChangeSchema },
      },
    },
    async (request) => {
      const { entityId } = request.params;
      const changed = await operator.setEntityStatus({
        actor: actorOf(request),
        entityId,
        ...request.body,
        correlationId: request.id,
      });
      if (!changed.ok) throw problemOf(changed.error);
      if (changed.value.accounts === 'failed') {
        request.log.warn(
          { entityId },
          'Accounts of the entity out of step at the identity provider',
        );
      }
      return changed.value;
    },
  );

  app.post(
    '/api/operator/entities/:entityId/heads',
    {
      config: { rateLimit: inviteRateLimit },
      preValidation: app.requireCapability('operator:head:invite'),
      schema: {
        params: entityParams,
        headers: idempotencyHeaders,
        body: inviteHeadRequestSchema,
        response: { 201: invitedEntitySchema },
      },
    },
    async (request, reply) => {
      const input = { ...request.params, ...request.body };
      const userId = await claimResourceId(
        operator.claimIdempotencyKey,
        request,
        'operator:head:invite',
        input,
      );
      const invited = await operator.inviteHead({
        actor: actorOf(request),
        userId,
        ...input,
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
    '/api/operator/entities/:entityId/heads/:userId/resend',
    {
      config: { rateLimit: inviteRateLimit },
      preValidation: app.requireCapability('operator:head:invite'),
      schema: {
        params: headParams,
        headers: idempotencyHeaders,
        response: { 201: invitedMemberSchema },
      },
    },
    async (request, reply) => {
      const deliveryId = await claimResourceId(
        operator.claimIdempotencyKey,
        request,
        'operator:invitation:resend',
        request.params,
      );
      const resent = await operator.resendHeadInvitation({
        actor: actorOf(request),
        ...request.params,
        deliveryId,
        correlationId: request.id,
      });
      if (!resent.ok) throw problemOf(resent.error);
      return reply.code(201).send(resent.value);
    },
  );

  app.delete(
    '/api/operator/entities/:entityId/heads/:userId',
    {
      preValidation: app.requireCapability('operator:head:invite'),
      schema: { params: headParams },
    },
    async (request, reply) => {
      const revoked = await operator.revokeHeadInvitation({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!revoked.ok) throw problemOf(revoked.error);
      warnOfOpenAccount(request, request.params.userId, revoked.value.account);
      return reply.code(204).send();
    },
  );

  return Promise.resolve();
};
