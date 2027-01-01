import type { AuditActivityLog, SuggestionDecision } from './ports.ts';

// Recorded as of who decided, also when it is somebody else's retry that completes it.
export const recordDecision = (
  deps: { activityLog: AuditActivityLog },
  { suggestionId, decision, entryId, decidedBy }: SuggestionDecision,
  where: {
    entityId: string;
    auditId: string;
    proposalId: string;
    correlationId: string | undefined;
  },
): Promise<void> => {
  const { entityId, auditId, proposalId, correlationId } = where;
  return deps.activityLog.record({
    id: entryId,
    entityId,
    recordedBy: decidedBy,
    origin: 'user',
    action: `audits:plan_suggestion:${decision}`,
    subject: { type: 'audit', id: auditId },
    details: { proposalId, suggestionId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
};
