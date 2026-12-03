import { auditsCatalog } from '@app/audits/contracts';
import type { Database } from '@app/database/client';
import {
  createRole,
  disableUser,
  endSession,
  linkExternalIdentity,
  provisionEntity,
  purgeExpiredSessions,
  recordActivity,
  registerUser,
  resolveActor,
  resumeSession,
  type RoleTemplate,
  startSession,
} from '@app/platform/application';
import {
  createCaslAccessPolicy,
  createDrizzleActivityLog,
  createDrizzleEntityRepository,
  createDrizzleRoleRepository,
  createDrizzleSessionStore,
  createDrizzleUserRepository,
  createPostgresIdentityDirectory,
} from '@app/platform/infrastructure';

type InputOf<T> = T extends (deps: never, input: infer I) => unknown ? I : never;

export const moduleCatalogs = [auditsCatalog];

export const defaultRoles: readonly RoleTemplate[] = [
  { name: 'Auditor', capabilities: auditsCatalog.capabilities },
];

export function composePlatform(db: Database) {
  const entities = createDrizzleEntityRepository(db);
  const roles = createDrizzleRoleRepository(db);
  const users = createDrizzleUserRepository(db);
  const identities = createPostgresIdentityDirectory(db);
  const sessions = createDrizzleSessionStore(db);
  const activityLog = createDrizzleActivityLog(db);
  const catalogs = moduleCatalogs;
  const sessionDeps = { identities, roles, catalogs, sessions, activityLog, now: () => new Date() };

  return {
    entityExists: (entityId: string) => entities.exists(entityId),
    provisionEntity: (input: InputOf<typeof provisionEntity>) =>
      provisionEntity({ entities, catalogs, defaultRoles }, input),
    createRole: (input: InputOf<typeof createRole>) => createRole({ roles, catalogs }, input),
    roleIdByName: (input: { entityId: string; name: string }) =>
      roles.findIdByName(input.entityId, input.name),
    registerUser: (input: InputOf<typeof registerUser>) => registerUser({ users, roles }, input),
    linkExternalIdentity: (input: InputOf<typeof linkExternalIdentity>) =>
      linkExternalIdentity({ users }, input),
    disableUser: (input: InputOf<typeof disableUser>) => disableUser({ users }, input),
    resolveActor: (input: InputOf<typeof resolveActor>) =>
      resolveActor({ identities, roles, catalogs }, input),
    startSession: (input: InputOf<typeof startSession>) => startSession(sessionDeps, input),
    resumeSession: (input: InputOf<typeof resumeSession>) => resumeSession(sessionDeps, input),
    endSession: (input: InputOf<typeof endSession>) => endSession({ sessions, activityLog }, input),
    recordActivity: (input: InputOf<typeof recordActivity>) =>
      recordActivity({ activityLog }, input),
    purgeExpiredSessions: () => purgeExpiredSessions({ sessions }),
    accessPolicy: createCaslAccessPolicy(),
  };
}
