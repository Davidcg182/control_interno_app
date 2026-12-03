export type { AccessPolicy, AccessSubject } from './access-policy.ts';
export type { Actor } from './actor.ts';
export { createRole } from './create-role.ts';
export { disableUser } from './disable-user.ts';
export { endSession } from './end-session.ts';
export { linkExternalIdentity } from './link-external-identity.ts';
export type {
  EntityRepository,
  IdentityDirectory,
  RoleRepository,
  SessionStore,
  UserRepository,
} from './ports.ts';
export { purgeExpiredSessions } from './purge-expired-sessions.ts';
export { provisionEntity, type RoleTemplate } from './provision-entity.ts';
export { registerUser, type RegisterUserError } from './register-user.ts';
export { resolveActor } from './resolve-actor.ts';
export { resumeSession } from './resume-session.ts';
export { startSession, type SessionDeps } from './start-session.ts';
