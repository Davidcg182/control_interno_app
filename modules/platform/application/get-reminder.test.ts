import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { getReminder } from './get-reminder.ts';
import { plantReminders } from './testing/reminder-fixture.ts';

describe('getReminder', () => {
  it('returns the reminder of the actor on the subject', async () => {
    const { deps, ana, ofAna } = await plantReminders();

    expect(await getReminder(deps, { actor: ana, subject: ofAna.subject })).toEqual({
      ok: true,
      value: ofAna.reminder,
    });
  });

  it.each([
    ['a subject without reminder', () => ({ type: 'audit' as const, id: newId() })],
    [
      'the reminder of another user',
      (s: Awaited<ReturnType<typeof plantReminders>>) => s.ofBea.subject,
    ],
  ])('answers not_found for %s', async (_case, subjectOf) => {
    const s = await plantReminders();

    expect(await getReminder(s.deps, { actor: s.ana, subject: subjectOf(s) })).toEqual({
      ok: false,
      error: 'not_found',
    });
  });
});
