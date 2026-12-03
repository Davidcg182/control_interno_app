import type { Audit, AuditType } from '../domain/audit.ts';
import type { AuditParticipant, AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditActor } from './actor.ts';

export interface AuditView {
  id: string;
  title: string;
  type: AuditType;
  role: AuditParticipantRole;
  createdAt: Date;
}

// Reads are limited to the audits the user takes part in: participation is applied in the query,
// within the entity, so another user's audit and a missing one look the same.
export interface AuditRepository {
  // Audit and lead in one transaction; idempotent by audit id.
  create(audit: Audit, lead: AuditParticipant): Promise<void>;
  findForParticipant(entityId: string, auditId: string, userId: string): Promise<AuditView | null>;
  listForParticipant(entityId: string, userId: string, limit: number): Promise<AuditView[]>;
}

export interface AuditActivity {
  id: string;
  entityId: string;
  recordedBy: string;
  origin: 'user';
  action: 'audits:audit:created';
  subject: { type: 'audit'; id: string };
  correlationId?: string;
}

// Consumer port of the platform activity log, as if it crossed the network: plain DTO, no shared
// transaction, idempotent by entry id.
export interface AuditActivityLog {
  record(entry: AuditActivity): Promise<void>;
}

export interface AuditAccessPolicy {
  can(actor: AuditActor, capability: string): boolean;
}
