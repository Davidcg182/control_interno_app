import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import fp from 'fastify-plugin';

const header = 'x-correlation-id';
const acceptable = /^[A-Za-z0-9-]{8,64}$/;

// Reused from the caller when it is safe to echo into headers and logs; otherwise a new one.
export function correlationIdOf(raw: IncomingMessage): string {
  const received = raw.headers[header];
  return typeof received === 'string' && acceptable.test(received) ? received : randomUUID();
}

export const correlationId = fp(
  (fastify) => {
    fastify.addHook('onRequest', (request, reply, done) => {
      reply.header(header, request.id);
      done();
    });
  },
  { name: 'correlation-id' },
);
