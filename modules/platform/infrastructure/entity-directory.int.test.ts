import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { inviteMember, provisionEntity, registerUser, resolveActor } from '../application/index.ts';
import { testCatalogs, testRoleTemplates } from '../application/testing/catalogs.ts';
import { createFakeIdentityAccounts } from '../application/testing/fake-identity-accounts.ts';
import { createFakeMailer } from '../application/testing/fake-mailer.ts';
import { testMailContext } from '../application/testing/team-fixture.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEmailDeliveryRepository } from './drizzle-email-delivery-repository.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleTeamRepository } from './drizzle-team-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { createPostgresEntityDirectory } from './postgres-entity-directory.ts';
import { createPostgresIdentityDirectory } from './postgres-identity-directory.ts';
import { createPostgresInvitationDirectory } from './postgres-invitation-directory.ts';

const headCapability = 'platform:role:assign';
const issuer = 'https://idp.test';
const { db, close } = runtimeDatabase();
const directory = createPostgresEntityDirectory(db);
const deps = {
  entities: createDrizzleEntityRepository(db),
  roles: createDrizzleRoleRepository(db),
  users: createDrizzleUserRepository(db),
  identities: createPostgresIdentityDirectory(db),
  team: createDrizzleTeamRepository(db),
  invitations: createPostgresInvitationDirectory(db),
  activityLog: createDrizzleActivityLog(db),
  emailDeliveries: createDrizzleEmailDeliveryRepository(db),
  accounts: createFakeIdentityAccounts().accounts,
  mail: { mailer: createFakeMailer().mailer, ...testMailContext },
  catalogs: testCatalogs,
  defaultRoles: testRoleTemplates,
  policy: {
    can: (actor: { capabilities: readonly string[] }, c: string) => actor.capabilities.includes(c),
  },
  now: () => new Date(),
};

afterAll(close);

async function plantEntity(name: string) {
  const entity = await provisionEntity(deps, { name });
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const roleId = async (role: string) => String(await deps.roles.findIdByName(entityId, role));
  const plant = async (role: string) => {
    const subject = newId();
    const email = `${subject}@itagui.gov.co`;
    const input = { entityId, displayName: role, email, issuer, subject };
    const user = await registerUser(deps, { ...input, roleId: await roleId(role) });
    if (!user.ok) throw new Error(user.error);
    return { userId: user.value.userId, subject, email };
  };
  return { entityId, roleId, plant };
}

describe('PostgresEntityDirectory', () => {
  it('lists each entity with its heads of control and nobody else', async () => {
    const a = await plantEntity('Alcaldía A');
    const b = await plantEntity('Alcaldía B');
    const head = await a.plant('Jefe de Control');
    await a.plant('Auditor');
    await b.plant('Auxiliar');
    const actor = await resolveActor(deps, { issuer, subject: head.subject });
    if (!actor.ok) throw new Error(actor.error);
    const invitedId = newId();
    const invitedEmail = `${invitedId}@itagui.gov.co`;
    await inviteMember(deps, {
      actor: actor.value,
      userId: invitedId,
      name: 'Marta',
      email: invitedEmail,
      roleId: await a.roleId('Jefe de Control'),
    });

    const listed = await directory.list(headCapability);

    const own = listed.filter((e) => [a.entityId, b.entityId].includes(e.entityId));
    expect(own).toEqual([
      {
        entityId: b.entityId,
        name: 'Alcaldía B',
        createdAt: expect.any(Date) as Date,
        status: 'active',
        deactivation: null,
        heads: [],
      },
      {
        entityId: a.entityId,
        name: 'Alcaldía A',
        createdAt: expect.any(Date) as Date,
        status: 'active',
        deactivation: null,
        heads: [
          {
            userId: head.userId,
            displayName: 'Jefe de Control',
            email: head.email,
            status: 'active',
            invitationExpiresAt: null,
            emailStatus: null,
          },
          {
            userId: invitedId,
            displayName: 'Marta',
            email: invitedEmail,
            status: 'invited',
            invitationExpiresAt: expect.any(Date) as Date,
            emailStatus: 'sent',
          },
        ],
      },
    ]);
  });

  it('shows only the status of the latest invitation email', async () => {
    const a = await plantEntity('Alcaldía');
    const head = await a.plant('Jefe de Control');
    const draft = { kind: 'invitation', entityId: a.entityId, userId: head.userId } as const;
    const [first, second] = [newId(), newId()];
    await deps.emailDeliveries.claim({ ...draft, id: first });
    await deps.emailDeliveries.expireInvitations(a.entityId, head.userId, second);
    await deps.emailDeliveries.claim({ ...draft, id: second });

    const own = (await directory.list(headCapability)).find((e) => e.entityId === a.entityId);

    expect(own?.heads.map((h) => h.emailStatus)).toEqual(['pending']);
  });

  it('shows since when an entity is deactivated, with the last note, and nothing once it is back', async () => {
    const { entityId } = await plantEntity('Alcaldía');
    const set = (status: 'active' | 'deactivated', note: string | null) =>
      deps.entities.setStatus({ id: newId(), entityId, status, note, changedByUserId: newId() });
    const own = async () =>
      (await directory.list(headCapability)).find((e) => e.entityId === entityId);
    await set('deactivated', 'Primera');
    await set('active', null);

    expect(await own()).toMatchObject({ status: 'active', deactivation: null });

    const last = await set('deactivated', 'Falta de pago');
    expect(await own()).toMatchObject({
      status: 'deactivated',
      deactivation: { at: last?.changedAt, note: 'Falta de pago' },
    });
  });

  it('leaves the tables closed without an entity context', async () => {
    const a = await plantEntity('Alcaldía');

    const ids = await db.execute<{ entity_id: string }>(
      sql`select * from list_entity_ids()`,
      'objects',
    );
    const names = await db.execute(sql`select name from entities`, 'objects');

    expect(ids).toContainEqual({ entity_id: a.entityId });
    expect(ids.length).toBeLessThanOrEqual(200);
    expect(names).toEqual([]);
  });
});
