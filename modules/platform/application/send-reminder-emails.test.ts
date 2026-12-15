import { describe, expect, it } from 'vitest';
import type { Actor } from './actor.ts';
import { createRole } from './create-role.ts';
import { disableUser } from './disable-user.ts';
import { registerUser } from './register-user.ts';
import { resolveActor } from './resolve-actor.ts';
import { scheduleReminder } from './schedule-reminder.ts';
import { sendReminderEmails } from './send-reminder-emails.ts';
import { testCatalogs } from './testing/catalogs.ts';
import { createFakeMailer } from './testing/fake-mailer.ts';
import { createFakeReminderSubjects } from './testing/fake-reminder-subjects.ts';
import {
  auditorRoleOf,
  createInMemoryPlatform,
  plantEntity,
} from './testing/in-memory-platform.ts';
import { testIssuer } from './testing/sessions.ts';
import { testMailContext } from './testing/team-fixture.ts';

async function setup() {
  const platform = createInMemoryPlatform();
  const fake = createFakeReminderSubjects();
  const mailer = createFakeMailer();
  const clock = { today: '2026-12-01' };
  const deps = {
    ...platform,
    catalogs: testCatalogs,
    subjects: fake.subjects,
    mail: { mailer: mailer.mailer, ...testMailContext },
    today: () => clock.today,
  };

  const plantUser = async (entityId: string, name: string, email: string | undefined) => {
    const registered = await registerUser(deps, {
      entityId,
      displayName: name,
      ...(email === undefined ? {} : { email }),
      issuer: testIssuer,
      subject: `${entityId}-${name}`,
      roleId: auditorRoleOf(platform, entityId),
    });
    if (!registered.ok) throw new Error(registered.error);
    const actor = await resolveActor(deps, { issuer: testIssuer, subject: `${entityId}-${name}` });
    if (!actor.ok) throw new Error(actor.error);
    return actor.value;
  };

  const plantReminder = async (actor: Actor, dueOn: string, earlyNoticeDays = 1) => {
    const subject = fake.plantAudit(actor, 'Auditoría al proceso de contratación');
    const scheduled = await scheduleReminder(deps, { actor, subject, dueOn, earlyNoticeDays });
    if (!scheduled.ok) throw new Error(scheduled.error);
    return subject;
  };

  const run = (today: string) => {
    clock.today = today;
    return sendReminderEmails(deps);
  };

  const itagui = await plantEntity(platform, 'Itagüí');
  const ana = await plantUser(itagui, 'ana', 'ana@itagui.gov.co');
  return { platform, deps, mailer, clock, plantUser, plantReminder, run, itagui, ana };
}

describe('sendReminderEmails', () => {
  it('emails each notice of a reminder once: upcoming, due today and overdue', async () => {
    const { mailer, plantReminder, run, ana } = await setup();
    await plantReminder(ana, '2026-12-15', 2);

    const runs = [];
    for (const today of ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']) {
      runs.push(await run(today));
    }
    await run('2026-12-20');

    expect(runs.map((r) => r.sent)).toEqual([0, 1, 0, 1, 1]);
    expect(mailer.sent.map((email) => [email.to, email.subject])).toEqual([
      ['ana@itagui.gov.co', 'Recordatorio de Control Interno: vence el 15 de diciembre de 2026'],
      ['ana@itagui.gov.co', 'Recordatorio de Control Interno: vence hoy'],
      ['ana@itagui.gov.co', 'Recordatorio de Control Interno: venció el 15 de diciembre de 2026'],
    ]);
    expect(mailer.sent[0]?.text).toContain('«Auditoría al proceso de contratación»');
    expect(mailer.sent[0]?.text).toContain('https://control-interno.test');
  });

  it('does not repeat a notice when run twice on the same day', async () => {
    const { mailer, plantReminder, run, ana } = await setup();
    await plantReminder(ana, '2026-12-15');

    expect(await run('2026-12-15')).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(await run('2026-12-15')).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(mailer.sent).toHaveLength(1);
  });

  it('retries a notice whose email failed', async () => {
    const { mailer, plantReminder, run, ana } = await setup();
    await plantReminder(ana, '2026-12-15');
    mailer.control.failing = 'mail_unavailable';

    expect(await run('2026-12-15')).toEqual({ sent: 0, failed: 1, skipped: 0 });
    mailer.control.failing = null;
    expect(await run('2026-12-15')).toEqual({ sent: 1, failed: 0, skipped: 0 });
  });

  it('sends the notices again for the new date of a rescheduled reminder', async () => {
    const { deps, mailer, clock, plantReminder, run, ana } = await setup();
    const subject = await plantReminder(ana, '2026-12-15');
    await run('2026-12-14');
    clock.today = '2026-12-14';
    await scheduleReminder(deps, { actor: ana, subject, dueOn: '2026-12-20', earlyNoticeDays: 1 });

    await run('2026-12-19');

    expect(mailer.sent.map((email) => email.subject)).toEqual([
      'Recordatorio de Control Interno: vence el 15 de diciembre de 2026',
      'Recordatorio de Control Interno: vence el 20 de diciembre de 2026',
    ]);
  });

  it('skips a disabled user, a user without email and one who no longer sees the subject', async () => {
    const { platform, deps, mailer, plantUser, plantReminder, run, itagui, ana } = await setup();
    const bea = await plantUser(itagui, 'bea', 'bea@itagui.gov.co');
    const noEmail = await plantUser(itagui, 'carlos', undefined);
    await plantReminder(ana, '2026-12-15');
    await plantReminder(bea, '2026-12-15');
    await plantReminder(noEmail, '2026-12-15');
    await disableUser(deps, { entityId: itagui, userId: ana.userId });
    const role = await createRole(deps, {
      entityId: itagui,
      name: 'Sin auditorías',
      capabilities: ['platform:access'],
    });
    if (!role.ok) throw new Error(role.error);
    await platform.team.change(itagui, () => ({
      ok: true,
      value: { kind: 'set_role', userId: bea.userId, roleId: role.value.roleId },
    }));

    const result = await run('2026-12-15');

    expect(result).toEqual({ sent: 0, failed: 0, skipped: 2 });
    expect(mailer.sent).toEqual([]);
  });

  it('serves every entity, each delivery recorded in its own', async () => {
    const { platform, mailer, plantUser, plantReminder, run, ana } = await setup();
    const envigado = await plantEntity(platform, 'Envigado');
    const pedro = await plantUser(envigado, 'pedro', 'pedro@envigado.gov.co');
    await plantReminder(ana, '2026-12-15');
    await plantReminder(pedro, '2026-12-15');

    await run('2026-12-15');

    expect(mailer.sent.map((email) => email.to).sort()).toEqual([
      'ana@itagui.gov.co',
      'pedro@envigado.gov.co',
    ]);
    expect(
      platform.store.emailDeliveries.map((d) => [d.entityId, d.userId, d.kind, d.status]),
    ).toEqual(
      expect.arrayContaining([
        [ana.entityId, ana.userId, 'reminder', 'sent'],
        [envigado, pedro.userId, 'reminder', 'sent'],
      ]),
    );
  });
});
