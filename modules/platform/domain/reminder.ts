import { err, ok, type Result } from '@app/kernel/result';
import { addDays, compareDates, isCalendarDate } from './calendar-date.ts';

export const reminderSubjectTypes = ['audit'] as const;
export type ReminderSubjectType = (typeof reminderSubjectTypes)[number];

export interface ReminderSubject {
  readonly type: ReminderSubjectType;
  readonly id: string;
}

export const earlyNoticeDayOptions = [1, 2] as const;
export type EarlyNoticeDays = (typeof earlyNoticeDayOptions)[number];

const isEarlyNoticeDays = (days: number): days is EarlyNoticeDays =>
  (earlyNoticeDayOptions as readonly number[]).includes(days);

export const reminderNotices = ['upcoming', 'due_today', 'overdue'] as const;
export type ReminderNotice = (typeof reminderNotices)[number];

export type ReminderError =
  'invalid_due_date' | 'due_date_not_in_future' | 'invalid_early_notice_days';

const maxLabelLength = 200;

export interface ReminderProps {
  readonly id: string;
  readonly entityId: string;
  readonly userId: string;
  readonly subject: ReminderSubject;
  readonly subjectLabel: string;
  readonly dueOn: string;
  readonly earlyNoticeDays: EarlyNoticeDays;
}

// One per user and subject: scheduling again reschedules it. today is the date in the entity's
// time zone, which the caller resolves.
export class Reminder implements ReminderProps {
  readonly id: string;
  readonly entityId: string;
  readonly userId: string;
  readonly subject: ReminderSubject;
  readonly subjectLabel: string;
  readonly dueOn: string;
  readonly earlyNoticeDays: EarlyNoticeDays;

  private constructor(props: ReminderProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.userId = props.userId;
    this.subject = props.subject;
    this.subjectLabel = props.subjectLabel;
    this.dueOn = props.dueOn;
    this.earlyNoticeDays = props.earlyNoticeDays;
  }

  static schedule(
    input: Omit<ReminderProps, 'earlyNoticeDays'> & { earlyNoticeDays: number; today: string },
  ): Result<Reminder, ReminderError> {
    const { today, earlyNoticeDays, ...props } = input;
    if (!isCalendarDate(props.dueOn)) return err('invalid_due_date');
    if (compareDates(props.dueOn, today) <= 0) return err('due_date_not_in_future');
    if (!isEarlyNoticeDays(earlyNoticeDays)) return err('invalid_early_notice_days');
    return ok(
      new Reminder({
        ...props,
        earlyNoticeDays,
        subjectLabel: props.subjectLabel.slice(0, maxLabelLength),
      }),
    );
  }
}

// The single rule for every notice channel: the web today, a daily job later.
export function noticeFor(
  reminder: Pick<ReminderProps, 'dueOn' | 'earlyNoticeDays'>,
  today: string,
): ReminderNotice | null {
  const fromDue = compareDates(today, reminder.dueOn);
  if (fromDue > 0) return 'overdue';
  if (fromDue === 0) return 'due_today';
  if (compareDates(today, addDays(reminder.dueOn, -reminder.earlyNoticeDays)) >= 0) {
    return 'upcoming';
  }
  return null;
}
