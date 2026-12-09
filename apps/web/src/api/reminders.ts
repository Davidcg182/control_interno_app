import {
  type ReminderDto,
  type ReminderNoticeDto,
  reminderNoticeListSchema,
  reminderSchema,
} from '@app/platform/contracts';
import { queryOptions } from '@tanstack/react-query';
import { ApiProblem, deleteResource, getJson, putJson } from './client';

export interface ReminderSubjectRef {
  subjectType: ReminderDto['subjectType'];
  subjectId: string;
}

const reminderPath = ({ subjectType, subjectId }: ReminderSubjectRef) =>
  `/api/reminders/${subjectType}/${encodeURIComponent(subjectId)}`;

export const reminderNoticesKey = ['reminders'] as const;

// Read when the app loads and after each change, never on a timer nor on focus: every call wakes
// the database, which scales to zero.
export const reminderNoticesQueryOptions = queryOptions({
  queryKey: reminderNoticesKey,
  queryFn: () => getJson('/api/reminders', reminderNoticeListSchema),
  refetchOnWindowFocus: false,
});

export const reminderQueryOptions = (subject: ReminderSubjectRef) =>
  queryOptions({
    queryKey: [...reminderNoticesKey, subject.subjectType, subject.subjectId],
    queryFn: async (): Promise<ReminderDto | null> => {
      try {
        return await getJson(reminderPath(subject), reminderSchema);
      } catch (error) {
        if (error instanceof ApiProblem && error.status === 404) return null;
        throw error;
      }
    },
    refetchOnWindowFocus: false,
  });

export const scheduleReminder = (
  subject: ReminderSubjectRef,
  body: { dueOn: string; earlyNoticeDays: 1 | 2 },
) => putJson(reminderPath(subject), reminderSchema, { body });

export const completeReminder = (subject: ReminderSubjectRef) =>
  deleteResource(reminderPath(subject));

// dueOn is a calendar day: formatted in UTC, where it was parsed, so it never shifts a day.
const dueOnFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone: 'UTC' });

export const formatDueOn = (dueOn: string) => dueOnFormat.format(new Date(dueOn));

export function noticeText({ notice, subjectLabel, dueOn }: ReminderNoticeDto): string {
  const subject = `Tu auditoría «${subjectLabel}»`;
  if (notice === 'overdue') return `${subject} venció el ${formatDueOn(dueOn)}`;
  if (notice === 'due_today') return `${subject} vence hoy`;
  return `${subject} está próxima a vencer (vence el ${formatDueOn(dueOn)})`;
}
