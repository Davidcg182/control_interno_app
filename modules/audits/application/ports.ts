import type { Result } from '@app/kernel/result';
import type { Audit, AuditType } from '../domain/audit.ts';
import type { AuditParticipant, AuditParticipantRole } from '../domain/audit-participant.ts';
import type { FindingProposal } from '../domain/finding-proposal.ts';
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

export type FindingDraftChunkKind = 'evidence' | 'regulation' | 'procedure';

// Chunk ids are opaque: an internal alias would tell the model which chunk is expected (S0-04).
export interface FindingDraftRequest {
  auditDate: string;
  audit: { process: string; objective: string; scope: string; criteria: string };
  notes: string | null;
  chunks: {
    chunkId: string;
    kind: FindingDraftChunkKind;
    source: string;
    text: string;
    validFrom?: string;
    validTo?: string;
  }[];
}

export type FindingDraftFailure = 'unavailable' | 'invalid_output';

// One adapter per model provider arrives in phase 1, chosen by the entity's AI plan.
export interface FindingDrafter {
  draft(request: FindingDraftRequest): Promise<Result<FindingProposal, FindingDraftFailure>>;
}
