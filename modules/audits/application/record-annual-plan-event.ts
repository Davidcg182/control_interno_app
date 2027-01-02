import type { AuditActivityLog } from './ports.ts';

// Only ids: neither the reason of an annulment nor anything of the file reaches the log.
export const recordAnnualPlanEvent = (
  deps: { activityLog: AuditActivityLog },
  event: {
    id: string;
    entityId: string;
    recordedBy: string;
    action: 'audits:annual_plan:registered' | 'audits:annual_plan:annulled';
    versionId: string;
    correlationId: string | undefined;
  },
): Promise<void> => {
  const { versionId, correlationId, ...entry } = event;
  return deps.activityLog.record({
    ...entry,
    origin: 'user',
    subject: { type: 'annual_audit_plan_version', id: versionId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
};
