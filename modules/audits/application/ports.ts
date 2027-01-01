import type { Result } from '@app/kernel/result';
import type { Audit, AuditType } from '../domain/audit.ts';
import type { AuditParticipant, AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditPlanContent, PlanChange, PlanInForce } from '../domain/audit-plan.ts';
import type { ChosenRegulation, SelectionChange } from '../domain/audit-regulations.ts';
import type { AuditStepState } from '../domain/audit-steps.ts';
import type { FindingProposal } from '../domain/finding-proposal.ts';
import type { AuditActor } from './actor.ts';

export interface AuditRecord {
  id: string;
  title: string;
  type: AuditType;
  // The part of the user asked for; null when they read it without taking part.
  role: AuditParticipantRole | null;
  createdAt: Date;
  completedSteps: number;
}

export interface AuditView extends Omit<AuditRecord, 'completedSteps'> {
  steps: AuditStepState[];
  canManageParticipants: boolean;
  canAssignLead: boolean;
}

export interface AuditPlanRecord extends PlanInForce {
  id: string;
  version: number;
  content: AuditPlanContent;
  updatedBy: string;
  updatedAt: Date;
  // The id of the activity entry of its last change: recording it again leaves one.
  lastChangeId: string;
}

export interface AuditPlanState {
  plan: AuditPlanRecord | null;
  chosenCodes: readonly string[];
  completedSteps: number;
}

// Reads are limited to the audits the user takes part in, or to every audit of the entity with
// includeAll. Either way another entity's audit and a missing one look the same.
export interface AuditRepository {
  // Audit and lead in one transaction; idempotent by audit id: a repeat adds no lead.
  create(audit: Audit, lead: AuditParticipant): Promise<void>;
  findVisible(
    entityId: string,
    auditId: string,
    userId: string,
    includeAll: boolean,
  ): Promise<AuditRecord | null>;
  listVisible(
    entityId: string,
    userId: string,
    includeAll: boolean,
    limit: number,
  ): Promise<AuditRecord[]>;
  listParticipants(
    entityId: string,
    auditId: string,
  ): Promise<{ userId: string; role: AuditParticipantRole }[]>;
  // false when the user already takes part: their role is left as it was.
  addParticipant(participant: AuditParticipant): Promise<boolean>;
  // Never removes the lead: false also for a participant who became it.
  removeParticipant(entityId: string, auditId: string, userId: string): Promise<boolean>;
  // In one transaction the current lead stays as auditor and this one leads; null when they did.
  assignLead(lead: AuditParticipant): Promise<{ previousLeadUserId: string } | null>;
  // The chosen national norms of an audit, by code; none chosen yet is an empty list.
  findSelection(entityId: string, auditId: string): Promise<ChosenRegulation[]>;
  // Simultaneous changes to an audit wait for each other: decide sees the choice the last one
  // left, and only what it answers is written. A refusal writes nothing.
  updateSelection<E extends string>(
    entityId: string,
    auditId: string,
    decide: (
      current: readonly ChosenRegulation[],
      usedInPlan: readonly string[],
    ) => Result<SelectionChange, E>,
  ): Promise<Result<SelectionChange, E | 'not_found'>>;
  // Like updateSelection, for how many steps are completed: decide answers the new number.
  updateProgress<E extends string>(
    entityId: string,
    auditId: string,
    decide: (completedSteps: number) => Result<number, E>,
  ): Promise<Result<number, E | 'not_found'>>;
  // The last version of the plan; null until somebody writes it.
  findPlan(entityId: string, auditId: string): Promise<AuditPlanRecord | null>;
  // Waits for the changes to the norms and the steps of the audit, and they for it: decide sees
  // what the last one left. Answers the plan as it stays, written only when it changed.
  updatePlan<R extends { ok: false }>(
    entityId: string,
    auditId: string,
    change: { planId: string; changeId: string; userId: string },
    decide: (state: AuditPlanState) => { ok: true; value: PlanChange } | R,
  ): Promise<
    | { ok: true; value: { changed: boolean; plan: AuditPlanRecord | null } }
    | { ok: false; error: 'not_found' }
    | R
  >;
  // The version of a form the documents of this audit use; null until one is pinned.
  findFormVersion(entityId: string, auditId: string, formCode: string): Promise<string | null>;
  // One by audit and form: pinning another replaces it.
  pinFormVersion(
    entityId: string,
    auditId: string,
    formCode: string,
    versionId: string,
  ): Promise<void>;
}

export interface AuditActivity {
  id: string;
  entityId: string;
  recordedBy: string;
  origin: 'user';
  action:
    | 'audits:audit:created'
    | 'audits:audit:lead_changed'
    | 'audits:audit:regulations_updated'
    | 'audits:audit:plan_updated'
    | 'audits:audit:plan_downloaded'
    | 'audits:participant:added'
    | 'audits:participant:removed';
  subject: { type: 'audit'; id: string };
  correlationId?: string;
  // Identifiers only; the platform log rejects anything else.
  details?: Readonly<Record<string, string>>;
}

// Consumer port of the platform activity log, as if it crossed the network: plain DTO, no shared
// transaction, idempotent by entry id.
export interface AuditActivityLog {
  record(entry: AuditActivity): Promise<void>;
}

export interface AuditAccessPolicy {
  can(actor: AuditActor, capability: string): boolean;
}

export interface AuditTeamMember {
  userId: string;
  displayName: string;
  canEdit: boolean;
}

// Consumer port of the platform team, as if it crossed the network: plain DTO, one call.
export interface AuditTeamDirectory {
  listActive(entityId: string): Promise<AuditTeamMember[]>;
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

export interface AvailableRegulation {
  code: string;
  title: string;
}

export interface RegulationSource {
  documentCode: string;
  documentTitle: string;
  citation: string;
  quote: string;
  similarity: number;
}

export type RegulationSearchAnswer =
  | { outcome: 'source'; sources: RegulationSource[] }
  | { outcome: 'no_source'; reason: string; explanation: string };

export interface RegulationSearchRequest {
  entityId: string;
  query: string;
  asOf: string;
  codes: readonly string[];
}

// Consumer port of the regulations module, as if it crossed the network: plain DTO, few calls.
// The search covers the codes given and every document of the entity.
export interface AuditRegulations {
  listAvailable(filters: { asOf: string }): Promise<AvailableRegulation[]>;
  search(request: RegulationSearchRequest): Promise<Result<RegulationSearchAnswer, 'unavailable'>>;
}

export type AuditFormOutput = 'docx' | 'pdf';

export interface AuditFormRequest {
  entityId: string;
  code: string;
  pinnedVersionId: string | null;
  // The day the audit was created, as YYYY-MM-DD.
  createdOn: string;
}

export type AuditFormInUse =
  { source: 'official'; versionId: string; formVersion: string } | { source: 'provisional' };

export interface AuditFormValues {
  readonly [field: string]: string | boolean | readonly AuditFormValues[];
}

// busy: too many documents at once, trying again may work.
export type AuditFormFailure = 'busy' | 'failed' | 'pdf_unavailable';

// Consumer port of the platform forms, as if it crossed the network: plain DTO, one call by
// document. Which version applies is decided there, from what the audit has pinned.
export interface AuditForms {
  describe(request: AuditFormRequest): Promise<AuditFormInUse>;
  render(
    request: AuditFormRequest & { values: AuditFormValues; output: AuditFormOutput },
  ): Promise<Result<{ bytes: Uint8Array; form: AuditFormInUse }, AuditFormFailure>>;
}
