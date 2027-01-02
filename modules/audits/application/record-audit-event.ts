import type { AuditActivity, AuditActivityLog } from './ports.ts';

export const recordAuditEvent = (
  deps: { activityLog: AuditActivityLog },
  event: Pick<AuditActivity, 'id' | 'recordedBy' | 'action' | 'details'>,
  where: { entityId: string; auditId: string; correlationId: string | undefined },
): Promise<void> => {
  const { entityId, auditId, correlationId } = where;
  return deps.activityLog.record({
    ...event,
    entityId,
    origin: 'user',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
};
