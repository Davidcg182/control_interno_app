import type { FastifyReply } from 'fastify';

const contentTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};

// A fixed ASCII name: a title or a person in the header would reach proxies and logs. The security
// plugin adds nosniff. Fastify sends a Buffer as it is, past the response serializer.
export const sendAttachment = (
  reply: FastifyReply,
  file: { name: string; format: keyof typeof contentTypes; bytes: Uint8Array },
) =>
  reply
    .type(contentTypes[file.format])
    .header('content-disposition', `attachment; filename="${file.name}.${file.format}"`)
    .header('cache-control', 'no-store')
    .send(Buffer.from(file.bytes));
