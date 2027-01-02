import type {
  addChecklistItem,
  changeChecklistItem,
  ChecklistView,
  downloadChecklist,
  getChecklist,
  getChecklistForm,
  moveChecklistItem,
  removeChecklistItem,
} from '@app/audits/application';
import {
  addChecklistItemRequestSchema,
  changeChecklistItemRequestSchema,
  type ChecklistDto,
  checklistFormSchema,
  checklistSchema,
  downloadAuditFormRequestSchema,
  moveChecklistItemRequestSchema,
} from '@app/audits/contracts';
import type { FastifyRequest } from 'fastify';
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
import { sendAttachment } from '../../send-attachment.ts';
import { signedDto } from './audit-plan-dto.ts';

export interface AuditChecklistRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  getChecklist: UseCase<typeof getChecklist>;
  addChecklistItem: UseCase<typeof addChecklistItem>;
  changeChecklistItem: UseCase<typeof changeChecklistItem>;
  moveChecklistItem: UseCase<typeof moveChecklistItem>;
  removeChecklistItem: UseCase<typeof removeChecklistItem>;
  getChecklistForm: UseCase<typeof getChecklistForm>;
  downloadChecklist: UseCase<typeof downloadChecklist>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  not_found: [404, 'not_found', 'No such audit or question'],
  question_required: [400, 'validation_failed', 'The question is empty'],
  checklist_locked: [409, 'checklist_locked', 'The checklist does not change now'],
  checklist_item_changed: [
    409,
    'checklist_item_changed',
    'Somebody else changed the question since it was read',
  ],
  criterion_not_in_plan: [
    409,
    'criterion_not_in_plan',
    'The approved plan does not have that criterion',
  ],
  too_many_items: [409, 'too_many_checklist_items', 'The checklist has as many as it can'],
  busy: [503, 'reader_busy', 'Another document is being made'],
  pdf_unavailable: [503, 'pdf_unavailable', 'The PDF converter does not answer'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const checklistDto = ({ items, ...checklist }: ChecklistView): ChecklistDto => ({
  ...checklist,
  items: items.map((item) => ({ ...item, lastChange: signedDto(item.lastChange) })),
});

const params = z.object({ auditId: z.uuid() });
const itemParams = params.extend({ itemId: z.uuid() });

// Every change answers the whole checklist, so whoever saves also sees what the others did.
export const auditChecklistRoutes: FastifyPluginAsyncZod<{
  checklist: AuditChecklistRouteUseCases;
}> = (app, { checklist }) => {
  const toRead = app.requireCapability('audits:audit:read');
  const toChange = app.requireCapability('audits:checklist:update');
  const path = '/api/audits/:auditId/checklist';
  const response = { 200: checklistSchema };

  const current = async (request: FastifyRequest, auditId: string) => {
    const found = await checklist.getChecklist({ actor: actorOf(request), auditId });
    if (!found.ok) throw problemOf(found.error);
    return checklistDto(found.value);
  };

  app.get(path, { preValidation: toRead, schema: { params, response } }, (request) =>
    current(request, request.params.auditId),
  );

  app.post(
    `${path}/items`,
    {
      preValidation: toChange,
      schema: {
        params,
        headers: idempotencyHeaders,
        body: addChecklistItemRequestSchema,
        response: { 201: checklistSchema },
      },
    },
    async (request, reply) => {
      const { auditId } = request.params;
      const input = { auditId, ...request.body };
      const added = await checklist.addChecklistItem({
        ...input,
        actor: actorOf(request),
        itemId: await claimResourceId(
          checklist.claimIdempotencyKey,
          request,
          'audits:checklist_item:add',
          input,
        ),
        correlationId: request.id,
      });
      if (!added.ok) throw problemOf(added.error);
      return reply.code(201).send(await current(request, auditId));
    },
  );

  // The revision makes a repeat harmless, so it needs no Idempotency-Key; nor do the two below,
  // which leave the same order and the same question removed.
  app.put(
    `${path}/items/:itemId`,
    {
      preValidation: toChange,
      schema: { params: itemParams, body: changeChecklistItemRequestSchema, response },
    },
    async (request) => {
      const changed = await checklist.changeChecklistItem({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!changed.ok) throw problemOf(changed.error);
      return current(request, request.params.auditId);
    },
  );

  app.put(
    `${path}/items/:itemId/position`,
    {
      preValidation: toChange,
      schema: { params: itemParams, body: moveChecklistItemRequestSchema, response },
    },
    async (request) => {
      const moved = await checklist.moveChecklistItem({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
      });
      if (!moved.ok) throw problemOf(moved.error);
      return current(request, request.params.auditId);
    },
  );

  app.delete(
    `${path}/items/:itemId`,
    { preValidation: toChange, schema: { params: itemParams, response } },
    async (request) => {
      const removed = await checklist.removeChecklistItem({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!removed.ok) throw problemOf(removed.error);
      return current(request, request.params.auditId);
    },
  );

  app.get(
    `${path}/form`,
    { preValidation: toRead, schema: { params, response: { 200: checklistFormSchema } } },
    async (request) => {
      const found = await checklist.getChecklistForm({
        actor: actorOf(request),
        ...request.params,
      });
      if (!found.ok) throw problemOf(found.error);
      return found.value;
    },
  );

  // A POST, like the one of the plan: it pins the version of the form and leaves a trace.
  app.post(
    `${path}/downloads`,
    {
      preValidation: toRead,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params, body: downloadAuditFormRequestSchema },
    },
    async (request, reply) => {
      const { output } = request.body;
      const document = await checklist.downloadChecklist({
        actor: actorOf(request),
        ...request.params,
        output,
        correlationId: request.id,
      });
      if (!document.ok) {
        // Unexpected: every design was inspected when registered. Thrown plain so it is logged.
        if (document.error === 'failed') throw new Error('The checklist could not be filled');
        throw problemOf(document.error);
      }
      return sendAttachment(reply, { name: 'FO-EM-04', format: output, bytes: document.value });
    },
  );

  return Promise.resolve();
};
