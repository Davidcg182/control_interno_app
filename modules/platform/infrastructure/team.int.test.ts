import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  acceptInvitation,
  type AccessPolicy,
  changeMemberRole,
  inviteMember,
  inviteTenant,
  listTeam,
  registerUser,
  resolveActor,
  revokeInvitation,
} from '../application/index.ts';
import {
  operatorTemplate,
  testCatalogs,
  testRoleTemplates,
} from '../application/testing/catalogs.ts';
import { createFakeIdentityAccounts } from '../application/testing/fake-identity-accounts.ts';
import { createFakeMailer } from '../application/testing/fake-mailer.ts';
import { plantOperator } from '../application/testing/operator-fixture.ts';
import { testMailContext } from '../application/testing/team-fixture.ts';
import { createDrizzleEmailDeliveryRepository } from './drizzle-email-delivery-repository.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleTeamRepository } from './drizzle-team-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { externalIdentities, userRoles, users } from './platform.schema.ts';
import { createPostgresIdentityDirectory } from './postgres-identity-directory.ts';
import { createPostgresInvitationDirectory } from './postgres-invitation-directory.ts';

const issuer = 'https://idp.test/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const policy: AccessPolicy = { can: (actor, c) => actor.capabilities.includes(c) };
const identity = createFakeIdentityAccounts();
const deps = {
  entities: createDrizzleEntityRepository(db),
  roles: createDrizzleRoleRepository(db),
  users: createDrizzleUserRepository(db),
  identities: createPostgresIdentityDirectory(db),
  team: createDrizzleTeamRepository(db),
  invitations: createPostgresInvitationDirectory(db),
  activityLog: createDrizzleActivityLog(db),
  emailDeliveries: createDrizzleEmailDeliveryRepository(db),
  accounts: identity.accounts,
  mail: { mailer: createFakeMailer().mailer, ...testMailContext },
  catalogs: testCatalogs,
  defaultRoles: testRoleTemplates,
  operatorRole: operatorTemplate,
  policy,
  now: () => new Date(),
};

afterAll(async () => {
  await close();
  await owner.end();
});

const address = () => `${newId()}@itagui.gov.co`;

const roleIdOf = async (entityId: string, name: string) => {
  const id = await deps.roles.findIdByName(entityId, name);
  if (!id) throw new Error(`no role ${name}`);
  return id;
};

const actorOf = async (subject: string) => {
  const actor = await resolveActor(deps, { issuer, subject });
  if (!actor.ok) throw new Error(actor.error);
  return actor.value;
};

// The subject of the account that the invitation created and linked.
const subjectOf = async (entityId: string, userId: string) => {
  const linked = await deps.users.identityOf(entityId, userId, issuer);
  if (!linked) throw new Error(`no identity linked to ${userId}`);
  return linked.subject;
};

// The full path of a new entity: invited by the operator, accepted at the first login.
async function plantEntityWithHead(email = address()) {
  const invited = await inviteTenant(deps, {
    actor: await plantOperator(deps),
    entityId: newId(),
    entityName: 'Alcaldía',
    email,
    name: 'Jefa',
  });
  if (!invited.ok) throw new Error(invited.error);
  const subject = await subjectOf(invited.value.entityId, invited.value.userId);
  const accepted = await acceptInvitation(deps, { issuer, subject, emailVerified: true });
  if (!accepted.ok) throw new Error(accepted.error);
  return { entityId: invited.value.entityId, head: await actorOf(subject), email };
}

const invite = async (
  head: Awaited<ReturnType<typeof actorOf>>,
  role: string,
  email = address(),
) => {
  const userId = newId();
  const result = await inviteMember(deps, {
    actor: head,
    userId,
    name: 'Invitado',
    email,
    roleId: await roleIdOf(head.entityId, role),
  });
  return { result, userId, email };
};

// Ages an invitation: the database decides expiry with its own clock.
const expire = (userId: string) =>
  owner.query(
    `update users set invitation_expires_at = now() - interval '1 second' where id = $1`,
    [userId],
  );

const rowsOf = async (email: string) => {
  const { rows } = await owner.query<{ status: string }>(
    'select status from users where lower(email) = $1',
    [email],
  );
  return rows.map((row) => row.status);
};

describe('invitations in Postgres', () => {
  it('brings an invited person in, with their role, name and joined entry', async () => {
    const { head } = await plantEntityWithHead();

    expect(head.displayName).toBe('Jefa');
    expect(head.capabilities).toContain('platform:role:assign');
    const { rows } = await owner.query(
      'select action, subject_id from activity_log_entries where recorded_by = $1',
      [head.userId],
    );
    expect(rows).toEqual([{ action: 'platform:user:joined', subject_id: head.userId }]);
  });

  it('keeps one email in the whole platform, whatever its spelling or entity', async () => {
    const taken = await plantEntityWithHead();
    const other = await plantEntityWithHead();

    const { result } = await invite(other.head, 'Auditor', taken.email.toUpperCase());

    expect(result).toEqual({
      ok: false,
      error: 'email_already_registered',
      registeredSince: expect.any(Date) as Date,
    });
    const newcomer = await registerUser(deps, {
      entityId: other.entityId,
      displayName: 'Duplicado',
      email: taken.email,
      issuer,
      subject: newId(),
    });
    expect(newcomer).toEqual({ ok: false, error: 'email_already_registered' });
    expect(await rowsOf(taken.email)).toEqual(['active']);
  });

  it('refuses, by the index alone, an invitation that loses the race for an email', async () => {
    const taken = await plantEntityWithHead();
    const other = await plantEntityWithHead();
    const blind = {
      ...deps,
      invitations: { ...deps.invitations, registeredSince: () => Promise.resolve(null) },
    };

    const result = await inviteMember(blind, {
      actor: other.head,
      userId: newId(),
      name: 'Invitado',
      email: taken.email,
      roleId: await roleIdOf(other.entityId, 'Auditor'),
    });

    expect(result).toMatchObject({ ok: false, error: 'email_already_registered' });
    expect(await rowsOf(taken.email)).toEqual(['active']);
  });

  it('frees the email of an expired invitation and of a revoked one', async () => {
    const { head } = await plantEntityWithHead();
    const other = await plantEntityWithHead();
    const expired = await invite(head, 'Auditor');
    const subject = await subjectOf(head.entityId, expired.userId);
    await expire(expired.userId);

    expect(await deps.invitations.findPending({ issuer, subject })).toBeNull();
    expect(await deps.invitations.registeredSince(expired.email)).toBeNull();
    const again = await invite(other.head, 'Auditor', expired.email);
    expect(again.result.ok).toBe(true);
    expect(await rowsOf(expired.email)).toEqual(['invited']);

    await revokeInvitation(deps, { actor: other.head, userId: again.userId });
    expect(await rowsOf(expired.email)).toEqual([]);
    expect((await invite(head, 'Auditor', expired.email)).result.ok).toBe(true);
  });

  it('deletes the identity of a revoked invitation and of an expired one with the person', async () => {
    const { head } = await plantEntityWithHead();
    const revoked = await invite(head, 'Auditor');
    const expired = await invite(head, 'Auditor');
    const identitiesOf = async (userId: string) => {
      const { rows } = await owner.query('select id from external_identities where user_id = $1', [
        userId,
      ]);
      return rows.length;
    };
    expect([await identitiesOf(revoked.userId), await identitiesOf(expired.userId)]).toEqual([
      1, 1,
    ]);

    await revokeInvitation(deps, { actor: head, userId: revoked.userId });
    await expire(expired.userId);
    await deps.invitations.releaseExpired(expired.email);

    expect([await identitiesOf(revoked.userId), await identitiesOf(expired.userId)]).toEqual([
      0, 0,
    ]);
    expect(await rowsOf(expired.email)).toEqual([]);
  });

  it('finds a pending invitation only by its exact issuer and subject', async () => {
    const { head } = await plantEntityWithHead();
    const { userId } = await invite(head, 'Auditor');
    const subject = await subjectOf(head.entityId, userId);
    const pending = { userId, entityId: head.entityId };

    expect(await deps.invitations.findPending({ issuer, subject })).toEqual(pending);
    expect(await deps.invitations.findPending({ issuer: `${issuer}/`, subject })).toBeNull();
    expect(await deps.invitations.findPending({ issuer, subject: newId() })).toBeNull();
    expect(await deps.invitations.findPending({ issuer, subject: '%' })).toBeNull();
  });

  it('finds no invitation of a deactivated entity until it is back (CA2, CA6)', async () => {
    const { head } = await plantEntityWithHead();
    const { entityId } = head;
    const { userId } = await invite(head, 'Auditor');
    const subject = await subjectOf(entityId, userId);
    const change = { entityId, note: null, changedByUserId: newId() };
    const accept = () => acceptInvitation(deps, { issuer, subject, emailVerified: true });

    await deps.entities.setStatus({ ...change, id: newId(), status: 'deactivated' });
    expect(await accept()).toEqual({ ok: false, error: 'no_invitation' });

    await deps.entities.setStatus({ ...change, id: newId(), status: 'active' });
    expect(await accept()).toEqual({ ok: true, value: { userId, entityId } });
  });

  it('hides the identity of a pending invitation from another entity', async () => {
    const { head } = await plantEntityWithHead();
    const other = await plantEntityWithHead();
    const { userId } = await invite(head, 'Auditor');

    const touched = await withEntityContext(db, other.entityId, async (tx) => ({
      seen: await tx.select().from(externalIdentities),
      deleted: await tx
        .delete(externalIdentities)
        .where(eq(externalIdentities.userId, userId))
        .returning(),
    }));

    expect(touched.seen.map((row) => row.userId)).toEqual([other.head.userId]);
    expect(touched.deleted).toEqual([]);
    expect(await subjectOf(head.entityId, userId)).toEqual(expect.any(String));
  });

  it('releases only an expired invitation: not a live one, not an account', async () => {
    const { head, email } = await plantEntityWithHead();
    const live = await invite(head, 'Auditor');
    const liveSubject = await subjectOf(head.entityId, live.userId);
    const headSubject = await subjectOf(head.entityId, head.userId);

    await deps.invitations.releaseExpired(email);
    await deps.invitations.releaseExpired(live.email);

    expect(await rowsOf(email)).toEqual(['active']);
    expect(await rowsOf(live.email)).toEqual(['invited']);
    expect(await deps.invitations.findPending({ issuer, subject: liveSubject })).toEqual({
      userId: live.userId,
      entityId: head.entityId,
    });
    expect(await deps.invitations.findPending({ issuer, subject: headSubject })).toBeNull();
  });

  it('lets only one of two simultaneous head invitations through', async () => {
    const { head } = await plantEntityWithHead();

    const both = await Promise.all([
      invite(head, 'Jefe de Control'),
      invite(head, 'Jefe de Control'),
    ]);

    expect(both.map(({ result }) => (result.ok ? 'ok' : result.error)).sort()).toEqual([
      'admin_limit_reached',
      'ok',
    ]);
  });

  it('keeps one active head when two heads demote each other at once', async () => {
    const { head } = await plantEntityWithHead();
    const invited = await invite(head, 'Jefe de Control');
    const subject = await subjectOf(head.entityId, invited.userId);
    await acceptInvitation(deps, { issuer, subject, emailVerified: true });
    const second = await actorOf(subject);
    const auditor = await roleIdOf(head.entityId, 'Auditor');

    const both = await Promise.all([
      changeMemberRole(deps, { actor: head, userId: second.userId, roleId: auditor }),
      changeMemberRole(deps, { actor: second, userId: head.userId, roleId: auditor }),
    ]);

    expect(both.map((r) => (r.ok ? 'ok' : r.error)).sort()).toEqual(['last_admin_required', 'ok']);
  });

  it('never lists or changes a member of another entity', async () => {
    const a = await plantEntityWithHead();
    const b = await plantEntityWithHead();

    const listed = await listTeam(deps, { actor: a.head });
    const attempt = await changeMemberRole(deps, {
      actor: a.head,
      userId: b.head.userId,
      roleId: await roleIdOf(a.entityId, 'Auditor'),
    });

    expect(listed.ok && listed.value.members.map((m) => m.userId)).toEqual([a.head.userId]);
    expect(attempt).toEqual({ ok: false, error: 'not_found' });
    const unfiltered = await withEntityContext(db, a.entityId, async (tx) => [
      ...(await tx.select().from(users)),
      ...(await tx.select().from(userRoles)),
    ]);
    expect(unfiltered.filter((row) => row.entityId !== a.entityId)).toEqual([]);
  });

  it('allows one role per user', async () => {
    const { head } = await plantEntityWithHead();

    await expect(
      withEntityContext(db, head.entityId, async (tx) =>
        tx.insert(userRoles).values({
          entityId: head.entityId,
          userId: head.userId,
          roleId: await roleIdOf(head.entityId, 'Auditor'),
        }),
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'user_roles_one_per_user' } });
  });
});
