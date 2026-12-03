import { newId } from '@app/kernel/id';
import type { AuditProps } from '../../domain/audit.ts';
import type { AuditParticipant } from '../../domain/audit-participant.ts';
import type { AuditActor } from '../actor.ts';
import type {
  AuditAccessPolicy,
  AuditActivity,
  AuditActivityLog,
  AuditRepository,
  AuditView,
} from '../ports.ts';

export interface InMemoryAudits {
  store: {
    audits: (AuditProps & { createdAt: Date })[];
    participants: AuditParticipant[];
    activityEntries: AuditActivity[];
    users: { entityId: string; userId: string }[];
  };
  audits: AuditRepository;
  activityLog: AuditActivityLog;
  policy: AuditAccessPolicy;
}

// Behaves like the adapters: reads are scoped to the entity and to the participant, writes are
// idempotent by id, and an entry must be recorded by a user of its entity (the platform's FK).
export function createInMemoryAudits(
  options: { now: () => Date } = { now: () => new Date() },
): InMemoryAudits {
  const store: InMemoryAudits['store'] = {
    audits: [],
    participants: [],
    activityEntries: [],
    users: [],
  };

  const viewsOf = (entityId: string, userId: string): AuditView[] =>
    store.participants
      .filter((p) => p.entityId === entityId && p.userId === userId)
      .flatMap((p) => {
        const audit = store.audits.find((a) => a.entityId === entityId && a.id === p.auditId);
        if (!audit) return [];
        const { id, title, type, createdAt } = audit;
        return [{ id, title, type, role: p.role, createdAt }];
      });

  const audits: AuditRepository = {
    create: (audit, lead) => {
      if (!store.audits.some((a) => a.entityId === audit.entityId && a.id === audit.id)) {
        const { id, entityId, title, type } = audit;
        store.audits.push({ id, entityId, title, type, createdAt: options.now() });
        store.participants.push(lead);
      }
      return Promise.resolve();
    },
    findForParticipant: (entityId, auditId, userId) =>
      Promise.resolve(viewsOf(entityId, userId).find((v) => v.id === auditId) ?? null),
    listForParticipant: (entityId, userId, limit) =>
      Promise.resolve(
        viewsOf(entityId, userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, limit),
      ),
  };

  const activityLog: AuditActivityLog = {
    record: (entry) => {
      if (
        !store.users.some((u) => u.entityId === entry.entityId && u.userId === entry.recordedBy)
      ) {
        return Promise.reject(new Error('recorded_by is not a user of the entity'));
      }
      if (!store.activityEntries.some((e) => e.id === entry.id)) store.activityEntries.push(entry);
      return Promise.resolve();
    },
  };

  const policy: AuditAccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };

  return { store, audits, activityLog, policy };
}

export const auditorCapabilities = ['audits:access', 'audits:audit:create', 'audits:audit:read'];

export function plantAuditor(
  audits: InMemoryAudits,
  options: { entityId?: string } = {},
): AuditActor {
  const user = { entityId: options.entityId ?? newId(), userId: newId() };
  audits.store.users.push(user);
  return { ...user, capabilities: auditorCapabilities, modules: ['audits'] };
}
