import type { Audit } from './audit.ts';

export const auditParticipantRoles = ['lead_auditor', 'auditor'] as const;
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
