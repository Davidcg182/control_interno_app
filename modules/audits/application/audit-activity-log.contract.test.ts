import { describeAuditActivityLogContract } from './testing/audit-activity-log-contract.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describeAuditActivityLogContract('in-memory fake', () => {
  const audits = createInMemoryAudits();
  return {
    activityLog: audits.activityLog,
    plantUser: () => Promise.resolve(plantAuditor(audits)),
    entriesOf: (entityId, auditId) =>
      Promise.resolve(
        audits.store.activityEntries.filter(
          (e) => e.entityId === entityId && e.subject.id === auditId,
        ),
      ),
  };
});
