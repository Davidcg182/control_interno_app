import type { FastifyInstance } from 'fastify';

// For a plugin of its own, so no other route reads files nor a body this large. Its routes check
// the permission in onRequest: preValidation runs after the body is read.
export function binaryBodyParser(
  app: Pick<FastifyInstance, 'removeAllContentTypeParsers' | 'addContentTypeParser'>,
  contentType: string,
  maxBytes: number,
): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    contentType,
    { parseAs: 'buffer', bodyLimit: maxBytes },
    (_request, body, done) => {
      done(null, body);
    },
  );
}
