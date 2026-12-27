import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import { Reminder } from '../domain/reminder.ts';
import { inviteTenant, registerUser } from '../application/index.ts';
import {
  operatorTemplate,
  testCatalogs,
  testRoleTemplates,
} from '../application/testing/catalogs.ts';
import { createFakeIdentityAccounts } from '../application/testing/fake-identity-accounts.ts';
import { createFakeMailer } from '../application/testing/fake-mailer.ts';
import { plantOperator } from '../application/testing/operator-fixture.ts';
import { testMailContext } from '../application/testing/team-fixture.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEmailDeliveryRepository } from './drizzle-email-delivery-repository.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleReminderRepository } from './drizzle-reminder-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleTeamRepository } from './drizzle-team-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { emailDeliveries } from './platform.schema.ts';
import { createPostgresIdentityDirectory } from './postgres-identity-directory.ts';
import { createPostgresInvitationDirectory } from './postgres-invitation-directory.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const deliveries = createDrizzleEmailDeliveryRepository(db);
const entities = createDrizzleEntityRepository(db);
const team = createDrizzleTeamRepository(db);
const reminders = createDrizzleReminderRepository(db);
const users = createDrizzleUserRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

// An entity whose first head is still invited: the user an invitation email goes to.
async function plantInvitee() {
  const deps = {
    entities,
    users,
    team,
    roles: createDrizzleRoleRepository(db),
    identities: createPostgresIdentityDirectory(db),
    // Its own repository: the deliveries the invitation leaves are not the ones under test.
    emailDeliveries: createDrizzleEmailDeliveryRepository(db),
    accounts: createFakeIdentityAccounts().accounts,
    mail: { mailer: createFakeMailer().mailer, ...testMailContext },
    invitations: createPostgresInvitationDirectory(db),
    activityLog: createDrizzleActivityLog(db),
    policy: { can: () => true },
    catalogs: testCatalogs,
    defaultRoles: testRoleTemplates,
    operatorRole: operatorTemplate,
    now: () => new Date(),
  };
  const invited = await inviteTenant(deps, {
    actor: await plantOperator(deps),
    entityId: newId(),
    entityName: 'Alcaldía',
    email: `${newId()}@itagui.gov.co`,
    name: 'Ana',
  });
  if (!invited.ok) throw new Error(invited.error);
  return invited.value;
}

const invitationOf = (user: { entityId: string; userId: string }, id = newId()) => ({
  kind: 'invitation' as const,
  id,
  ...user,
});

async function plantReminder() {
  const { entityId } = await plantInvitee();
  const user = await registerUser(
    { users, roles: createDrizzleRoleRepository(db) },
    { entityId, displayName: 'Bea', issuer: 'https://idp.test', subject: newId() },
  );
  if (!user.ok) throw new Error(user.error);
  const reminder = Reminder.schedule({
    id: newId(),
    entityId,
    userId: user.value.userId,
    subject: { type: 'audit', id: newId() },
    subjectLabel: 'Auditoría al proceso de contratación',
    dueOn: '2026-12-15',
    earlyNoticeDays: 1,
    today: '2026-12-09',
  });
  if (!reminder.ok) throw new Error(reminder.error);
  await reminders.save(reminder.value);
  return reminder.value;
}

const statusOf = async (id: string) => {
  const { rows } = await owner.query<{ status: string; failure_code: string | null }>(
    'select status, failure_code from email_deliveries where id = $1',
    [id],
  );
  return rows[0] ?? null;
};

describe('DrizzleEmailDeliveryRepository', () => {
  it('claims a new delivery as pending and settles it', async () => {
    const draft = invitationOf(await plantInvitee());

    expect(await deliveries.claim(draft)).toEqual({ claimed: true, id: draft.id });
    expect(await statusOf(draft.id)).toEqual({ status: 'pending', failure_code: null });

    await deliveries.settle(draft.entityId, draft.id, {
      status: 'failed',
      failureCode: 'mail_unavailable',
    });
    expect(await statusOf(draft.id)).toEqual({
      status: 'failed',
      failure_code: 'mail_unavailable',
    });
  });

  it('does not claim a delivery that was sent, and tells its status', async () => {
    const draft = invitationOf(await plantInvitee());
    await deliveries.claim(draft);
    await deliveries.settle(draft.entityId, draft.id, { status: 'sent' });

    expect(await deliveries.claim(draft)).toEqual({ claimed: false, id: draft.id, status: 'sent' });
  });

  it('claims again a failed delivery, and a pending one left for more than 10 minutes', async () => {
    const failed = invitationOf(await plantInvitee());
    await deliveries.claim(failed);
    await deliveries.settle(failed.entityId, failed.id, {
      status: 'failed',
      failureCode: 'mail_rejected',
    });
    const stale = invitationOf(await plantInvitee());
    await deliveries.claim(stale);
    await owner.query(
      `update email_deliveries set updated_at = now() - interval '11 minutes' where id = $1`,
      [stale.id],
    );
    const fresh = invitationOf(await plantInvitee());
    await deliveries.claim(fresh);

    expect(await deliveries.claim(failed)).toEqual({ claimed: true, id: failed.id });
    expect(await statusOf(failed.id)).toEqual({ status: 'pending', failure_code: null });
    expect(await deliveries.claim(stale)).toEqual({ claimed: true, id: stale.id });
    expect(await deliveries.claim(fresh)).toEqual({
      claimed: false,
      id: fresh.id,
      status: 'pending',
    });
  });

  it('lets only one of several concurrent claims send', async () => {
    const draft = invitationOf(await plantInvitee());

    const claims = await Promise.all(Array.from({ length: 5 }, () => deliveries.claim(draft)));

    expect(claims.filter((claim) => claim.claimed)).toHaveLength(1);
  });

  it('claims a reminder notice once per reminder, notice and due date', async () => {
    const reminder = await plantReminder();
    const draft = (notice: 'upcoming' | 'due_today', dueOn = reminder.dueOn) => ({
      kind: 'reminder' as const,
      id: newId(),
      entityId: reminder.entityId,
      userId: reminder.userId,
      reminderId: reminder.id,
      notice,
      dueOn,
    });
    const first = draft('upcoming');
    await deliveries.claim(first);
    await deliveries.settle(reminder.entityId, first.id, { status: 'sent' });

    expect(await deliveries.claim(draft('upcoming'))).toEqual({
      claimed: false,
      id: first.id,
      status: 'sent',
    });
    expect((await deliveries.claim(draft('due_today'))).claimed).toBe(true);
    expect((await deliveries.claim(draft('upcoming', '2026-12-20'))).claimed).toBe(true);
  });

  it('expires every other invitation delivery of the user and lists the latest one', async () => {
    const invitee = await plantInvitee();
    const first = invitationOf(invitee);
    await deliveries.claim(first);
    await deliveries.settle(invitee.entityId, first.id, { status: 'sent' });
    const second = invitationOf(invitee);
    await deliveries.claim(second);

    await deliveries.expireInvitations(invitee.entityId, invitee.userId, second.id);

    expect((await statusOf(first.id))?.status).toBe('expired');
    expect(await deliveries.latestInvitations(invitee.entityId)).toEqual([
      expect.objectContaining({ userId: invitee.userId, deliveryId: second.id, status: 'pending' }),
    ]);
  });

  it('forgets the deliveries of a revoked invitation and of a completed reminder', async () => {
    const invitee = await plantInvitee();
    const draft = invitationOf(invitee);
    await deliveries.claim(draft);
    const reminder = await plantReminder();
    const notice = {
      kind: 'reminder' as const,
      id: newId(),
      entityId: reminder.entityId,
      userId: reminder.userId,
      reminderId: reminder.id,
      notice: 'upcoming' as const,
      dueOn: reminder.dueOn,
    };
    await deliveries.claim(notice);

    await team.change(invitee.entityId, () => ({
      ok: true,
      value: { kind: 'revoke', userId: invitee.userId },
    }));
    await reminders.remove(reminder.entityId, reminder.userId, reminder.subject);

    expect(await statusOf(draft.id)).toBeNull();
    expect(await statusOf(notice.id)).toBeNull();
  });

  it('keeps the deliveries of one entity out of sight of another', async () => {
    const ofA = await plantInvitee();
    const ofB = await plantInvitee();
    const draft = invitationOf(ofA);
    await deliveries.claim(draft);

    const seenFromB = await withEntityContext(db, ofB.entityId, (tx) =>
      tx.select().from(emailDeliveries),
    );

    expect(seenFromB.map((row) => row.id)).not.toContain(draft.id);
    expect(
      (await deliveries.latestInvitations(ofB.entityId)).map((d) => d.deliveryId),
    ).not.toContain(draft.id);
    await deliveries.settle(ofB.entityId, draft.id, { status: 'sent' });
    expect((await statusOf(draft.id))?.status).toBe('pending');
  });
});
