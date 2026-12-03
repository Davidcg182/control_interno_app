import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fp from 'fastify-plugin';
import { ProblemError } from './problem-details.ts';

const changesData = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// In-memory per instance: a shared store would wake Neon on every request. The edge (Cloudflare)
// is what stops volume attacks. Why: docs/diseno/000-D0-6-seguridad-base.md.
export const authRateLimit = { max: 20, timeWindow: '1 minute', groupId: 'auth' };

export const security = fp(
  async (fastify, options: { publicOrigin: string }) => {
    await fastify.register(helmet, {
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      frameguard: { action: 'deny' },
    });
    await fastify.register(rateLimit, {
      global: true,
      max: 300,
      timeWindow: '1 minute',
      errorResponseBuilder: (_request, context) =>
        new ProblemError(
          context.statusCode,
          'rate_limited',
          `Too many requests, retry in ${context.after}`,
        ),
    });
    // CSRF: SameSite=Strict already keeps the session cookie off cross-site requests; a missing
    // Origin is rejected too, so a request that changes data must prove where it comes from.
    fastify.addHook('onRequest', (request, _reply, done) => {
      if (changesData.has(request.method) && request.headers.origin !== options.publicOrigin) {
        done(new ProblemError(403, 'forbidden_origin', 'The request origin is not allowed'));
        return;
      }
      done();
    });
  },
  { name: 'security' },
);
