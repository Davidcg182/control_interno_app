import type { AccountSync } from '@app/platform/application';
import type { FastifyRequest } from 'fastify';
import { ProblemError } from '../../plugins/problem-details.ts';

// What the routes that invite share, whether a head of control or the operator calls them.
export const inviteRateLimit = { max: 10, timeWindow: '1 minute' };

// Declared exception to D0-6: the holder exists elsewhere, but the entity is never named.
export const emailAlreadyRegistered = (registeredSince: Date) =>
  new ProblemError(409, 'email_already_registered', 'This email is already registered', {
    registeredSince: registeredSince.toISOString(),
  });

// The access already ended here: what is left is the account, which nobody can use in this app.
export function warnOfOpenAccount(request: FastifyRequest, userId: string, account: AccountSync) {
  if (account === 'failed') {
    request.log.warn({ userId }, 'Account left open at the identity provider');
  }
}
