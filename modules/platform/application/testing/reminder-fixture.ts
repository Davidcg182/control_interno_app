import type { Actor } from '../actor.ts';
import { registerUser } from '../register-user.ts';
import { scheduleReminder } from '../schedule-reminder.ts';
import { auditorActor, createFakeReminderSubjects } from './fake-reminder-subjects.ts';
import { auditorRoleOf, createInMemoryPlatform } from './in-memory-platform.ts';
import { plantActiveUser, testIssuer } from './sessions.ts';

// Ana and a colleague of her entity, each with a reminder on an audit of their own.
export async function plantReminders(today = '2026-12-09') {
  const platform = createInMemoryPlatform();
  const fake = createFakeReminderSubjects();
  const deps = { reminders: platform.reminders, subjects: fake.subjects, today: () => today };
  const ana = auditorActor(await plantActiveUser(platform, 'A', 'sub-ana'));
  const colleague = await registerUser(
    { users: platform.users, roles: platform.roles },
    {
      entityId: ana.entityId,
      displayName: 'Bea',
      issuer: testIssuer,
      subject: 'sub-bea',
      roleIds: [auditorRoleOf(platform, ana.entityId)],
    },
  );
  if (!colleague.ok) throw new Error(colleague.error);
  const bea = auditorActor({ entityId: ana.entityId, userId: colleague.value.userId });

  const plant = async (actor: Actor, dueOn: string) => {
    const subject = fake.plantAudit(actor, 'Auditoría al proceso de contratación');
    const scheduled = await scheduleReminder(deps, { actor, subject, dueOn, earlyNoticeDays: 1 });
    if (!scheduled.ok) throw new Error(scheduled.error);
    return { subject, reminder: scheduled.value };
  };

  return {
    platform,
    deps,
    ana,
    bea,
    ofAna: await plant(ana, '2026-12-15'),
    ofBea: await plant(bea, '2026-12-15'),
  };
}
