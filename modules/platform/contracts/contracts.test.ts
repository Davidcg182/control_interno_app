import { describe, expect, it } from 'vitest';
import { formVersionStatuses } from '../application/list-form-templates.ts';
import { emailStatuses } from '../domain/email-delivery.ts';
import { entityStatuses } from '../domain/entity-status.ts';
import { formFieldKinds } from '../domain/form-schema.ts';
import {
  earlyNoticeDayOptions,
  reminderNotices,
  reminderSubjectTypes,
} from '../domain/reminder.ts';
import {
  earlyNoticeDaysSchema,
  emailStatusSchema,
  entityStatusSchema,
  formFieldKindSchema,
  formVersionStatusSchema,
  reminderNoticeSchema,
  reminderSubjectTypeSchema,
  scheduleReminderRequestSchema,
} from './index.ts';

describe('platform contracts', () => {
  it('lists the same entity statuses as the domain', () => {
    expect(entityStatusSchema.options).toEqual([...entityStatuses]);
  });

  it('lists the same email statuses as the domain', () => {
    expect(emailStatusSchema.options).toEqual([...emailStatuses]);
  });

  it('lists the same form field kinds as the domain', () => {
    expect(formFieldKindSchema.options).toEqual([...formFieldKinds]);
  });

  it('lists the same form version statuses as the use case', () => {
    expect(formVersionStatusSchema.options).toEqual([...formVersionStatuses]);
  });

  it('lists the same reminder subject types, early notice days and notices as the domain', () => {
    expect(reminderSubjectTypeSchema.options).toEqual([...reminderSubjectTypes]);
    expect(earlyNoticeDaysSchema.options.map((o) => o.value)).toEqual([...earlyNoticeDayOptions]);
    expect(reminderNoticeSchema.shape.notice.options).toEqual([...reminderNotices]);
  });

  it('defaults the early notice to 1 day and rejects a malformed due date', () => {
    expect(scheduleReminderRequestSchema.parse({ dueOn: '2026-12-15' })).toEqual({
      dueOn: '2026-12-15',
      earlyNoticeDays: 1,
    });
    expect(scheduleReminderRequestSchema.safeParse({ dueOn: '15/12/2026' }).success).toBe(false);
  });
});
