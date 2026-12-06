import { type AuditActivityLog, createAudit, getAudit, listAudits } from '@app/audits/application';
import { createDrizzleAuditRepository } from '@app/audits/infrastructure';
import { auditsCatalog } from '@app/audits/contracts';
import type { Database } from '@app/database/client';
import {
  claimIdempotencyKey,
  createRole,
  disableUser,
  endSession,
  getEffectiveFormTemplateVersion,
  linkExternalIdentity,
  provisionEntity,
  purgeExpiredSessions,
  purgeIdempotencyKeys,
  recordActivity,
  registerFormTemplateVersion,
  registerUser,
  resolveActor,
  resumeSession,
  type RoleTemplate,
  startSession,
} from '@app/platform/application';
import {
  createCaslAccessPolicy,
  createDrizzleActivityLog,
  createDocxFormDesignInspector,
  createDrizzleEntityRepository,
  createDrizzleFormTemplateRepository,
  createDrizzleIdempotencyKeyStore,
  createDrizzleRoleRepository,
  createDrizzleSessionStore,
  createDrizzleUserRepository,
  createObjectStorageFormDesignStore,
  createPostgresIdentityDirectory,
} from '@app/platform/infrastructure';
import type { ObjectStorage } from '@app/storage/object-storage';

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
  const keys = createDrizzleIdempotencyKeyStore(db);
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
    claimIdempotencyKey: (input: InputOf<typeof claimIdempotencyKey>) =>
      claimIdempotencyKey({ keys }, input),
    purgeIdempotencyKeys: () => purgeIdempotencyKeys({ keys }),
    accessPolicy: createCaslAccessPolicy(),
  };
}

// Apart from composePlatform so the server and the seeds need no object storage configuration
// until something they run stores objects.
export function composeFormTemplates(db: Database, objectStorage: ObjectStorage) {
  const deps = {
    templates: createDrizzleFormTemplateRepository(db),
    designs: createObjectStorageFormDesignStore(objectStorage),
    inspector: createDocxFormDesignInspector(),
  };
  return {
    registerFormTemplateVersion: (input: InputOf<typeof registerFormTemplateVersion>) =>
      registerFormTemplateVersion(deps, input),
    getEffectiveFormTemplateVersion: (input: InputOf<typeof getEffectiveFormTemplateVersion>) =>
      getEffectiveFormTemplateVersion(deps, input),
  };
}

type Platform = ReturnType<typeof composePlatform>;

// audits never imports platform: its consumer ports are wired here to the platform facade.
export const auditActivityLogOf = (
  platform: Pick<Platform, 'recordActivity'>,
): AuditActivityLog => ({
  record: (entry) => platform.recordActivity(entry),
});

export function composeAudits(db: Database, platform: Platform) {
  const deps = {
    audits: createDrizzleAuditRepository(db),
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    createAudit: (input: InputOf<typeof createAudit>) => createAudit(deps, input),
    getAudit: (input: InputOf<typeof getAudit>) => getAudit(deps, input),
    listAudits: (input: InputOf<typeof listAudits>) => listAudits(deps, input),
  };
}
