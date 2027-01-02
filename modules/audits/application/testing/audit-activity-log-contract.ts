import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { AuditActivity, AuditActivityLog } from '../ports.ts';

export interface AuditActivityLogContractSetup {
  activityLog: AuditActivityLog;
  plantUser: () => Promise<{ entityId: string; userId: string }>;
  entriesOf: (entityId: string, subjectId: string) => Promise<AuditActivity[]>;
}

// Consumer side of the platform activity log: runs against the fake and against the adapter the
// composition root wires, so both keep the promises createAudit relies on.
export function describeAuditActivityLogContract(
  name: string,
  setup: () => AuditActivityLogContractSetup | Promise<AuditActivityLogContractSetup>,
): void {
  const createdBy = (user: { entityId: string; userId: string }): AuditActivity => {
    const auditId = newId();
    return {
      id: auditId,
      entityId: user.entityId,
      recordedBy: user.userId,
      origin: 'user',
      action: 'audits:audit:created',
      subject: { type: 'audit', id: auditId },
      correlationId: 'req-0123456789',
    };
  };

  describe(`AuditActivityLog contract (${name})`, () => {
    it('stores the entry with all its fields', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry = createdBy(await plantUser());

      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject.id)).toEqual([entry]);
    });

    it('stores the details of a change of lead', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry: AuditActivity = {
        ...createdBy(await plantUser()),
        action: 'audits:audit:lead_changed',
        details: { previousLeadUserId: newId(), leadUserId: newId() },
      };

      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject.id)).toEqual([entry]);
    });

    it('stores an entry whose subject is not an audit', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry: AuditActivity = {
        ...createdBy(await plantUser()),
        action: 'audits:annual_plan:registered',
        subject: { type: 'annual_audit_plan_version', id: newId() },
      };

      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject.id)).toEqual([entry]);
    });

    it('keeps a single entry when the same id is recorded twice', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry = createdBy(await plantUser());

      await activityLog.record(entry);
      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject.id)).toHaveLength(1);
    });

    it('rejects an entry recorded by a user of another entity', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const ana = await plantUser();
      const bea = await plantUser();
      const entry = createdBy({ entityId: ana.entityId, userId: bea.userId });

      await expect(activityLog.record(entry)).rejects.toThrow();
      expect(await entriesOf(ana.entityId, entry.subject.id)).toEqual([]);
    });
  });
}
