import { createAudit, getAudit, listAudits } from '@app/audits/application';
import { createInMemoryAudits } from '@app/audits/application/testing';
import {
  type AccessPolicy,
  claimIdempotencyKey,
  endSession,
  recordActivity,
  resumeSession,
  startSession,
} from '@app/platform/application';
import { type InMemoryPlatform, testCatalogs } from '@app/platform/application/testing';
import type { AppDeps } from '../app.ts';

// Wires the in-memory fakes the way composition-root.ts wires the adapters.
export function inMemoryDeps(platform: InMemoryPlatform, now: () => Date) {
  const sessionDeps = { ...platform, catalogs: testCatalogs, now };
  const accessPolicy: AccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };
  const fakeAudits = createInMemoryAudits({ now });
  const auditDeps = {
    audits: fakeAudits.audits,
    activityLog: {
      record: (entry) => recordActivity({ activityLog: platform.activityLog }, entry),
    },
    policy: accessPolicy,
  } satisfies Parameters<typeof createAudit>[0];
  const deps = {
    sessions: {
      startSession: (input) => startSession(sessionDeps, input),
      resumeSession: (input) => resumeSession(sessionDeps, input),
      endSession: (input) => endSession(sessionDeps, input),
    },
    accessPolicy,
    audits: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      createAudit: (input) => createAudit(auditDeps, input),
      getAudit: (input) => getAudit(auditDeps, input),
      listAudits: (input) => listAudits(auditDeps, input),
    },
  } satisfies Pick<AppDeps, 'sessions' | 'accessPolicy' | 'audits'>;
  return { deps, auditStore: fakeAudits.store };
}
