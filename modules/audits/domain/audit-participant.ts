import type { Audit } from './audit.ts';

export const auditParticipantRoles = ['lead_auditor', 'auditor', 'assistant'] as const;
export type AuditParticipantRole = (typeof auditParticipantRoles)[number];

export interface AuditParticipant {
  readonly auditId: string;
  readonly entityId: string;
  readonly userId: string;
  readonly role: AuditParticipantRole;
}

export const leadOf = (audit: Audit, userId: string): AuditParticipant => ({
  auditId: audit.id,
  entityId: audit.entityId,
  userId,
  role: 'lead_auditor',
});

// A null role is someone who reads the audit without taking part in it.
export const canEditContent = (
  role: AuditParticipantRole | null,
  granted: { editAny: boolean },
): boolean => granted.editAny || role === 'lead_auditor' || role === 'auditor';

// One person answers for the plan: its lead, or who edits every audit.
export const canEditPlan = (
  role: AuditParticipantRole | null,
  granted: { editAny: boolean },
): boolean => granted.editAny || role === 'lead_auditor';

// Everybody who takes part writes the checklist, the assistant too, and who edits every audit.
export const canEditChecklist = (
  role: AuditParticipantRole | null,
  granted: { editAny: boolean },
): boolean => granted.editAny || role !== null;

// Only the lead shares their audit; who may manage every audit needs no part in it.
export const canManageParticipants = (
  role: AuditParticipantRole | null,
  granted: { assignOwn: boolean; assignAny: boolean },
): boolean => granted.assignAny || (granted.assignOwn && role === 'lead_auditor');
