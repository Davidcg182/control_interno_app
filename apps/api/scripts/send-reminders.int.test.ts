import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { createFakeMailer, testMailContext } from '@app/platform/application/testing';
import { afterAll, describe, expect, it } from 'vitest';
import {
  auditRegulationsOf,
  composeAudits,
  composePlatform,
  composeRegulationSearch,
  composeReminders,
  noEmbeddingModel,
  noMail,
} from '../src/composition-root.ts';
import { runSendReminders } from './send-reminders.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const platform = composePlatform(db, noMail);
const audits = composeAudits(
  db,
  platform,
  auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel)),
);

afterAll(async () => {
  await close();
  await owner.end();
});

// An auditor with an email, an audit she leads and a reminder on it.
async function plantReminder(dueOn: string) {
  const entity = await platform.provisionEntity({ name: 'Alcaldía' });
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const subject = newId();
  const roleId = await platform.roleIdByName({ entityId, name: 'Auditor' });
  const user = await platform.registerUser({
    entityId,
    displayName: 'Ana',
    email: `ana-${newId()}@itagui.gov.co`,
    issuer: 'https://idp.test',
    subject,
    ...(roleId === null ? {} : { roleId }),
  });
  if (!user.ok) throw new Error(user.error);
  const actor = await platform.resolveActor({ issuer: 'https://idp.test', subject });
  if (!actor.ok) throw new Error(actor.error);
  const headSubject = newId();
  const headRoleId = await platform.roleIdByName({ entityId, name: 'Jefe de Control' });
  const head = await platform.registerUser({
    entityId,
    displayName: 'Jefe',
    issuer: 'https://idp.test',
    subject: headSubject,
    ...(headRoleId === null ? {} : { roleId: headRoleId }),
  });
  if (!head.ok) throw new Error(head.error);
  const headActor = await platform.resolveActor({
    issuer: 'https://idp.test',
    subject: headSubject,
  });
  if (!headActor.ok) throw new Error(headActor.error);
  const audit = await audits.createAudit({
    actor: headActor.value,
    auditId: newId(),
    title: 'Contratación',
    leadUserId: user.value.userId,
  });
  if (!audit.ok) throw new Error(audit.error);
  const reminders = composeReminders(db, audits, noMail, () => '2026-12-01');
  const scheduled = await reminders.scheduleReminder({
    actor: actor.value,
    subject: { type: 'audit', id: audit.value.id },
    dueOn,
    earlyNoticeDays: 1,
  });
  if (!scheduled.ok) throw new Error(scheduled.error);
  return { entityId, userId: user.value.userId };
}

const rowsOf = async (userId: string) => {
  const { rows } = await owner.query<{ notice: string; status: string }>(
    `select notice, status from email_deliveries where user_id = $1 order by created_at`,
    [userId],
  );
  return rows;
};

describe('pnpm reminders:send', () => {
  it('sends each due notice once, and a second run sends nothing new', async () => {
    const fake = createFakeMailer();
    const ana = await plantReminder('2026-12-15');
    const run = () =>
      runSendReminders({
        db,
        mail: { mailer: fake.mailer, appUrl: testMailContext.appUrl },
        today: () => '2026-12-15',
      });

    const first = await run();
    const second = await run();

    expect(first.exitCode).toBe(0);
    expect(first.lines[0]).toMatch(/^Reminder emails: sent \d+, failed 0, skipped \d+$/);
    expect(await rowsOf(ana.userId)).toEqual([{ notice: 'due_today', status: 'sent' }]);
    expect(second.lines[0]).toMatch(/^Reminder emails: sent 0, failed 0, skipped \d+$/);
    expect(fake.sent.filter((email) => email.subject.endsWith('vence hoy'))).toHaveLength(1);
  });

  it('exits 1 when an email fails, and the next run retries it', async () => {
    const fake = createFakeMailer();
    const ana = await plantReminder('2026-12-16');
    const run = () =>
      runSendReminders({
        db,
        mail: { mailer: fake.mailer, appUrl: testMailContext.appUrl },
        today: () => '2026-12-17',
      });
    fake.control.failing = 'mail_unavailable';

    const failed = await run();
    fake.control.failing = null;
    const retried = await run();

    expect(failed.exitCode).toBe(1);
    expect(retried.exitCode).toBe(0);
    expect(await rowsOf(ana.userId)).toEqual([{ notice: 'overdue', status: 'sent' }]);
  });
});
