import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { ReminderSubject } from '../../domain/reminder.ts';
import type { Actor } from '../actor.ts';
import type { ReminderSubjects } from '../ports.ts';

export interface ReminderSubjectsContractSetup {
  subjects: ReminderSubjects;
  // An auditor with audits:audit:read, in the given entity or in a new one.
  plantAuditor: (entityId?: string) => Promise<Actor>;
  plantAudit: (lead: Actor, title: string) => Promise<ReminderSubject>;
}

// Consumer side of the modules that own reminder subjects: runs against the fake and against the
// adapter the composition root wires, so both keep the promises scheduleReminder relies on.
export function describeReminderSubjectsContract(
  name: string,
  setup: () => ReminderSubjectsContractSetup | Promise<ReminderSubjectsContractSetup>,
): void {
  const title = 'Auditoría al proceso de contratación';

  describe(`ReminderSubjects contract (${name})`, () => {
    it('gives a participant the title of the audit as label', async () => {
      const { subjects, plantAuditor, plantAudit } = await setup();
      const ana = await plantAuditor();
      const audit = await plantAudit(ana, title);

      expect(await subjects.resolve(ana, audit)).toEqual({ label: title });
    });

    it.each([
      ['a user of the entity who does not take part', (ana: Actor) => ana.entityId],
      ['a user of another entity', () => undefined],
    ])('resolves nothing for %s', async (_case, entityOf) => {
      const { subjects, plantAuditor, plantAudit } = await setup();
      const ana = await plantAuditor();
      const audit = await plantAudit(ana, title);
      const other = await plantAuditor(entityOf(ana));

      expect(await subjects.resolve(other, audit)).toBeNull();
    });

    it('resolves nothing for an audit that does not exist', async () => {
      const { subjects, plantAuditor } = await setup();
      const ana = await plantAuditor();

      expect(await subjects.resolve(ana, { type: 'audit', id: newId() })).toBeNull();
    });

    it('resolves nothing for a participant without audits:audit:read', async () => {
      const { subjects, plantAuditor, plantAudit } = await setup();
      const ana = await plantAuditor();
      const audit = await plantAudit(ana, title);

      expect(await subjects.resolve({ ...ana, capabilities: ['audits:access'] }, audit)).toBeNull();
    });
  });
}
