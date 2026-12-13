import {
  createAudit,
  getAudit,
  getAuditRegulations,
  listAudits,
  setAuditRegulations,
} from '@app/audits/application';
import { createInMemoryAudits } from '@app/audits/application/testing';
import {
  type AccessPolicy,
  claimIdempotencyKey,
  completeReminder,
  endSession,
  getReminder,
  listReminderNotices,
  recordActivity,
  resumeSession,
  scheduleReminder,
  startSession,
} from '@app/platform/application';
import { type InMemoryPlatform, testCatalogs } from '@app/platform/application/testing';
import type { AppDeps } from '../app.ts';
import { entityTimeZone, reminderSubjectsOf } from '../composition-root.ts';
import { todayIn } from '../today-in.ts';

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
    regulations: fakeAudits.regulations,
    today: fakeAudits.today,
  } satisfies Parameters<typeof setAuditRegulations>[0];
  const auditUseCases = {
    claimIdempotencyKey: (input) => claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
    createAudit: (input) => createAudit(auditDeps, input),
    getAudit: (input) => getAudit(auditDeps, input),
    listAudits: (input) => listAudits(auditDeps, input),
    getAuditRegulations: (input) => getAuditRegulations(auditDeps, input),
    setAuditRegulations: (input) => setAuditRegulations(auditDeps, input),
  } satisfies AppDeps['audits'];
  const reminderDeps = {
    reminders: platform.reminders,
    subjects: reminderSubjectsOf(auditUseCases),
    today: todayIn(entityTimeZone, now),
  };
  const deps = {
    sessions: {
      startSession: (input) => startSession(sessionDeps, input),
      resumeSession: (input) => resumeSession(sessionDeps, input),
      endSession: (input) => endSession(sessionDeps, input),
    },
    accessPolicy,
    audits: auditUseCases,
    reminders: {
      scheduleReminder: (input) => scheduleReminder(reminderDeps, input),
      getReminder: (input) => getReminder(reminderDeps, input),
      completeReminder: (input) => completeReminder(reminderDeps, input),
      listReminderNotices: (input) => listReminderNotices(reminderDeps, input),
    },
  } satisfies Pick<AppDeps, 'sessions' | 'accessPolicy' | 'audits' | 'reminders'>;
  return { deps, auditStore: fakeAudits.store };
}
