import type { AccessPolicy } from '../access-policy.ts';
import type { Actor } from '../actor.ts';
import { createRole } from '../create-role.ts';
import { provisionEntity } from '../provision-entity.ts';
import { registerUser } from '../register-user.ts';
import { resolveActor } from '../resolve-actor.ts';
import { operatorTemplate, testCatalogs, testRoleTemplates } from './catalogs.ts';
import { createFakeIdentityAccounts } from './fake-identity-accounts.ts';
import { createFakeMailer } from './fake-mailer.ts';
import { createFakePendingEntityRequests } from './fake-pending-entity-requests.ts';
import { createInMemoryPlatform } from './in-memory-platform.ts';
import { plantOperator } from './operator-fixture.ts';
import { fakeClock, testIssuer } from './sessions.ts';

export const testMailContext = {
  productName: 'Control Interno',
  appUrl: 'https://control-interno.test',
  timeZone: 'America/Bogota',
};

export type SeededRole = 'Jefe de Control' | 'Auditor' | 'Auxiliar';

const policy: AccessPolicy = {
  can: (actor, capability) => actor.capabilities.includes(capability),
};

export function createTeamFixture() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const mailer = createFakeMailer();
  const identity = createFakeIdentityAccounts();
  const pendingRequests = createFakePendingEntityRequests();
  const deps = {
    ...platform,
    accounts: identity.accounts,
    requests: pendingRequests.requests,
    mail: { mailer: mailer.mailer, ...testMailContext },
    catalogs: testCatalogs,
    defaultRoles: testRoleTemplates,
    operatorRole: operatorTemplate,
    policy,
    now: clock.now,
  };

  const plantTeamEntity = async (name: string): Promise<string> => {
    const provisioned = await provisionEntity(deps, { name });
    if (!provisioned.ok) throw new Error(provisioned.error);
    return provisioned.value.entityId;
  };

  const roleIdOf = (entityId: string, name: string): string => {
    const role = platform.store.roles.find((r) => r.entityId === entityId && r.name === name);
    if (!role) throw new Error(`Entity ${entityId} has no role ${name}`);
    return role.id;
  };

  const plantMember = async (entityId: string, role: string, subject: string): Promise<Actor> => {
    const registered = await registerUser(deps, {
      entityId,
      displayName: subject,
      email: `${subject}@itagui.gov.co`,
      issuer: testIssuer,
      subject,
      roleId: roleIdOf(entityId, role),
    });
    if (!registered.ok) throw new Error(registered.error);
    const actor = await resolveActor(deps, { issuer: testIssuer, subject });
    if (!actor.ok) throw new Error(actor.error);
    return actor.value;
  };

  // A role between the seeded ones, to prove the rules look at capabilities and not at names.
  const plantCustomMember = async (
    entityId: string,
    subject: string,
    capabilities: string[],
  ): Promise<Actor> => {
    const role = await createRole(deps, { entityId, name: subject, capabilities });
    if (!role.ok) throw new Error(role.error);
    return plantMember(entityId, subject, subject);
  };

  const userOf = (userId: string) => platform.store.users.find((u) => u.id === userId);
  const subjectOf = (userId: string) =>
    platform.store.identities.find((i) => i.userId === userId)?.subject;
  const actions = () => platform.store.activityEntries.map((entry) => entry.action);

  return {
    platform,
    mailer,
    identity,
    pendingRequests,
    clock,
    deps,
    plantTeamEntity,
    plantMember,
    plantCustomMember,
    plantOperator: () => plantOperator(deps, 'operador'),
    roleIdOf,
    userOf,
    subjectOf,
    actions,
  };
}

export type TeamFixture = ReturnType<typeof createTeamFixture>;

export const days = (count: number) => count * 24 * 60;
