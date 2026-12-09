import type {
  completeReminder,
  getReminder,
  listReminderNotices,
  ReminderView,
  scheduleReminder,
} from '@app/platform/application';
import {
  type ReminderDto,
  reminderNoticeListSchema,
  reminderSchema,
  reminderSubjectParamsSchema,
  scheduleReminderRequestSchema,
} from '@app/platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface ReminderRouteUseCases {
  scheduleReminder: UseCase<typeof scheduleReminder>;
  getReminder: UseCase<typeof getReminder>;
  completeReminder: UseCase<typeof completeReminder>;
  listReminderNotices: UseCase<typeof listReminderNotices>;
}

const toDto = (view: ReminderView): ReminderDto => {
  const { subjectType, subjectId, subjectLabel, dueOn, earlyNoticeDays } = view;
  return { subjectType, subjectId, subjectLabel, dueOn, earlyNoticeDays };
};

const notFound = () => new ProblemError(404, 'not_found', 'No such reminder subject');

// Personal data of the actor: a session is enough to read or complete one's own reminders.
// Scheduling is authorized by the module that owns the subject, behind ReminderSubjects.
export const reminderRoutes: FastifyPluginAsyncZod<{ reminders: ReminderRouteUseCases }> = (
  app,
  { reminders },
) => {
  const subjectOf = (params: z.infer<typeof reminderSubjectParamsSchema>) => ({
    type: params.subjectType,
    id: params.subjectId,
  });

  app.get(
    '/api/reminders',
    { preHandler: app.requireActor, schema: { response: { 200: reminderNoticeListSchema } } },
    async (request) => {
      const notices = await reminders.listReminderNotices({ actor: actorOf(request) });
      return { notices: notices.map((n) => ({ ...toDto(n), notice: n.notice })) };
    },
  );

  app.get(
    '/api/reminders/:subjectType/:subjectId',
    {
      preHandler: app.requireActor,
      schema: { params: reminderSubjectParamsSchema, response: { 200: reminderSchema } },
    },
    async (request) => {
      const found = await reminders.getReminder({
        actor: actorOf(request),
        subject: subjectOf(request.params),
      });
      if (!found.ok) throw new ProblemError(404, 'not_found', 'No reminder on this subject');
      return toDto(found.value);
    },
  );

  app.put(
    '/api/reminders/:subjectType/:subjectId',
    {
      preHandler: app.requireActor,
      schema: {
        params: reminderSubjectParamsSchema,
        body: scheduleReminderRequestSchema,
        response: { 200: reminderSchema },
      },
    },
    async (request) => {
      const scheduled = await reminders.scheduleReminder({
        actor: actorOf(request),
        subject: subjectOf(request.params),
        dueOn: request.body.dueOn,
        earlyNoticeDays: request.body.earlyNoticeDays,
      });
      if (scheduled.ok) return toDto(scheduled.value);
      switch (scheduled.error) {
        case 'not_found':
          throw notFound();
        case 'due_date_not_in_future':
          throw new ProblemError(400, 'due_date_not_in_future', 'The due date must be after today');
        default:
          throw new ProblemError(400, 'validation_failed', 'The due date is not a valid date');
      }
    },
  );

  app.delete(
    '/api/reminders/:subjectType/:subjectId',
    { preHandler: app.requireActor, schema: { params: reminderSubjectParamsSchema } },
    async (request, reply) => {
      await reminders.completeReminder({
        actor: actorOf(request),
        subject: subjectOf(request.params),
      });
      return reply.code(204).send();
    },
  );

  return Promise.resolve();
};
