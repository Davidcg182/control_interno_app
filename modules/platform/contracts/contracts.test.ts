import { describe, expect, it } from 'vitest';
import { emailStatuses } from '../domain/email-delivery.ts';
import { formFieldKinds } from '../domain/form-schema.ts';
import {
  earlyNoticeDayOptions,
  reminderNotices,
  reminderSubjectTypes,
} from '../domain/reminder.ts';
import {
  earlyNoticeDaysSchema,
  emailStatusSchema,
  formFieldKindSchema,
  formSchemaInputSchema,
  reminderNoticeSchema,
  reminderSubjectTypeSchema,
  scheduleReminderRequestSchema,
} from './index.ts';

describe('platform contracts', () => {
  it('lists the same email statuses as the domain', () => {
    expect(emailStatusSchema.options).toEqual([...emailStatuses]);
  });

  it('lists the same form field kinds as the domain', () => {
    expect(formFieldKindSchema.options).toEqual([...formFieldKinds]);
  });

  it('reads a nested form schema and rejects unknown keys, so a typo does not pass silently', () => {
    const schema = {
      fields: [
        { name: 'auditTitle', kind: 'text', label: 'Título' },
        { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
      ],
    };

    expect(formSchemaInputSchema.parse(schema)).toEqual(schema);
    expect(
      formSchemaInputSchema.safeParse({ fields: [{ name: 'x', kind: 'text', feilds: [] }] })
        .success,
    ).toBe(false);
    expect(formSchemaInputSchema.safeParse({ fields: [{ name: 'x', kind: 'date' }] }).success).toBe(
      false,
    );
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
