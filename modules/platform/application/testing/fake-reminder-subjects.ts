import { newId } from '@app/kernel/id';
import type { ReminderSubject } from '../../domain/reminder.ts';
import type { Actor } from '../actor.ts';
import type { ReminderSubjects } from '../ports.ts';
import { auditorTemplate } from './catalogs.ts';

interface FakeAudit {
  entityId: string;
  id: string;
  title: string;
  participants: string[];
}

export const auditorActor = (user: { entityId: string; userId: string }): Actor => ({
  entityId: user.entityId,
  userId: user.userId,
  capabilities: auditorTemplate.capabilities,
  displayName: 'Ana',
  modules: ['audits'],
});

// Plays the audits module behind the port: an audit resolves for its participants who may read
// audits.
export function createFakeReminderSubjects() {
  const audits: FakeAudit[] = [];

  const subjects: ReminderSubjects = {
    resolve: (actor, subject) => {
      const audit = audits.find(
        (a) =>
          actor.capabilities.includes('audits:audit:read') &&
          a.entityId === actor.entityId &&
          a.id === subject.id &&
          a.participants.includes(actor.userId),
      );
      return Promise.resolve(audit ? { label: audit.title } : null);
    },
  };

  const plantAudit = (lead: Actor, title: string): ReminderSubject => {
    const audit = { entityId: lead.entityId, id: newId(), title, participants: [lead.userId] };
    audits.push(audit);
    return { type: 'audit', id: audit.id };
  };

  return { subjects, plantAudit };
}
