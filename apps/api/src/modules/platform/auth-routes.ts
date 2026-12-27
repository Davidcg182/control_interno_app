import { logoutResponseSchema } from '@app/platform/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type {
  IdentityProvider,
  LoginTransaction,
  RefusedLogin,
} from '../../identity/identity-provider.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { authRateLimit } from '../../plugins/security.ts';
import {
  clearSessionCookie,
  hostCookie,
  type SessionUseCases,
  sessionCookie,
  setSessionCookie,
} from '../../plugins/session.ts';

const loginCookie = '__Host-login';
// Lax, not Strict: the callback arrives as a cross-site navigation from the provider.
const loginCookieOptions = { ...hostCookie, sameSite: 'lax', signed: true } as const;
const loginLifetimeSeconds = 10 * 60;

const transactionSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  returnTo: z.string(),
});

export interface AuthRoutesOptions {
  publicOrigin: string;
  identityProvider: IdentityProvider;
  sessions: SessionUseCases;
}

// Only a path of this origin: "//host" and "/\host" are read by browsers as another host.
function safeReturnTo(requested: string | undefined, publicOrigin: string): string {
  if (requested === undefined || !/^\/(?![/\\])/.test(requested)) return '/';
  const target = new URL(requested, publicOrigin);
  return target.origin === publicOrigin ? `${target.pathname}${target.search}${target.hash}` : '/';
}

function readTransaction(request: FastifyRequest): LoginTransaction | null {
  const raw = request.cookies[loginCookie];
  if (raw === undefined) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid) return null;
  const decoded: unknown = JSON.parse(Buffer.from(unsigned.value, 'base64url').toString());
  const parsed = transactionSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

export const authRoutes: FastifyPluginAsyncZod<AuthRoutesOptions> = (app, options) => {
  const { publicOrigin, identityProvider, sessions } = options;
  const config = { rateLimit: authRateLimit };
  const backHome = (
    reply: FastifyReply,
    loginError: 'failed' | 'not_registered' | 'email_not_verified',
  ) => reply.redirect(`${publicOrigin}/?login_error=${loginError}`);

  app.get(
    '/api/auth/login',
    { config, schema: { querystring: z.object({ returnTo: z.string().max(2048).optional() }) } },
    async (request, reply) => {
      const returnTo = safeReturnTo(request.query.returnTo, publicOrigin);
      const started = await identityProvider.beginLogin({ returnTo }).catch((error: unknown) => {
        request.log.warn({ err: error }, 'Identity provider unavailable');
        throw new ProblemError(503, 'identity_provider_unavailable', 'Sign-in is unavailable');
      });
      const transaction = Buffer.from(JSON.stringify(started.transaction)).toString('base64url');
      reply.setCookie(loginCookie, transaction, {
        ...loginCookieOptions,
        maxAge: loginLifetimeSeconds,
      });
      return reply.redirect(started.url.href);
    },
  );

  app.get('/api/auth/callback', { config }, async (request, reply) => {
    reply.clearCookie(loginCookie, loginCookieOptions);
    const transaction = readTransaction(request);
    if (!transaction) return backHome(reply, 'failed');
    const callbackUrl = new URL(request.url, publicOrigin);
    const identity = await identityProvider
      .completeLogin(callbackUrl, transaction)
      .catch((error: unknown) => {
        request.log.warn({ err: error }, 'Login rejected');
        return null;
      });
    if (!identity) return backHome(reply, 'failed');
    const { issuer, subject, emailVerified, endProviderSession } = identity;
    // Otherwise the next sign-in silently reuses the refused account and never asks for another.
    // Without a server side logout (ZITADEL), the browser goes through the provider's logout page.
    const refuse = async (loginError: RefusedLogin) => {
      const ended = await endProviderSession().then(
        () => true,
        () => false,
      );
      if (ended) return backHome(reply, loginError);
      const viaBrowser = await identityProvider.logoutUrl(loginError).catch((error: unknown) => {
        request.log.warn({ err: error }, 'Provider session left open');
        return null;
      });
      return viaBrowser ? reply.redirect(viaBrowser.href) : backHome(reply, loginError);
    };
    const signIn = () => sessions.startSession({ issuer, subject, correlationId: request.id });
    let started = await signIn();
    if (!started.ok) {
      // An identity nobody knows may be an invited person signing in for the first time.
      const accepted = await sessions.acceptInvitation({
        issuer,
        subject,
        emailVerified,
        correlationId: request.id,
      });
      if (!accepted.ok) {
        const unverified = accepted.error === 'email_not_verified';
        return refuse(unverified ? 'email_not_verified' : 'not_registered');
      }
      started = await signIn();
    }
    if (!started.ok) return refuse('not_registered');
    setSessionCookie(reply, started.value.token);
    return reply.redirect(`${publicOrigin}${transaction.returnTo}`);
  });

  app.post(
    '/api/auth/logout',
    { config, schema: { response: { 200: logoutResponseSchema } } },
    async (request, reply) => {
      await sessions.endSession({
        token: request.cookies[sessionCookie] ?? '',
        correlationId: request.id,
      });
      clearSessionCookie(reply);
      return { logoutUrl: (await identityProvider.logoutUrl()).href };
    },
  );
  return Promise.resolve();
};
