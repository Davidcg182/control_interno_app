import cookie from '@fastify/cookie';
import type { Result } from '@app/kernel/result';
import type { Actor } from '@app/platform/application';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import fp from 'fastify-plugin';
import { ProblemError } from './problem-details.ts';

export interface SessionUseCases {
  startSession(input: {
    issuer: string;
    subject: string;
    correlationId?: string;
  }): Promise<Result<{ token: string; actor: Actor }, 'unknown_identity'>>;
  resumeSession(input: {
    token: string;
  }): Promise<Result<{ actor: Actor; sessionId: string }, 'no_session'>>;
  endSession(input: { token: string; correlationId?: string }): Promise<void>;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
  }
  interface FastifyInstance {
    requireActor: preHandlerAsyncHookHandler;
  }
}

// __Host- makes the browser refuse the cookie unless it is Secure, host-only and Path=/.
export const sessionCookie = '__Host-session';
export const hostCookie = { path: '/', httpOnly: true, secure: true } as const;
const absoluteLifetimeSeconds = 8 * 60 * 60;

export const setSessionCookie = (reply: FastifyReply, token: string) =>
  reply.setCookie(sessionCookie, token, {
    ...hostCookie,
    sameSite: 'strict',
    maxAge: absoluteLifetimeSeconds,
  });

export const clearSessionCookie = (reply: FastifyReply) =>
  reply.clearCookie(sessionCookie, { ...hostCookie, sameSite: 'strict' });

export function actorOf(request: FastifyRequest): Actor {
  if (!request.actor) throw new Error('Route reads the actor without the requireActor preHandler');
  return request.actor;
}

export const session = fp(
  async (fastify, options: { cookieSecret: string; sessions: SessionUseCases }) => {
    await fastify.register(cookie, { secret: options.cookieSecret });
    fastify.decorateRequest('actor', null);
    fastify.decorate('requireActor', async (request: FastifyRequest, reply: FastifyReply) => {
      const token = request.cookies[sessionCookie] ?? '';
      const resumed = await options.sessions.resumeSession({ token });
      if (!resumed.ok) {
        clearSessionCookie(reply);
        throw new ProblemError(401, 'unauthenticated', 'Sign in to continue');
      }
      request.actor = resumed.value.actor;
    });
  },
  { name: 'session' },
);
