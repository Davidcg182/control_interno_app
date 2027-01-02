import type { Result } from '@app/kernel/result';
import type { AnnualPlanVersion, NewAnnualPlanAnnulment } from '../domain/annual-audit-plan.ts';
import type { Audit, AuditType } from '../domain/audit.ts';
import type { AuditParticipant, AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditPlanContent, PlanChange, PlanInForce } from '../domain/audit-plan.ts';
import type {
  ChecklistItem,
  ChecklistItemContent,
  ChecklistState,
  ItemChange,
} from '../domain/checklist.ts';
import type { ChosenRegulation, SelectionChange } from '../domain/audit-regulations.ts';
import type { AuditStepState } from '../domain/audit-steps.ts';
import type { DrawnSignature, PlanSigner } from '../domain/drawn-signature.ts';
import type { PlanToAttend } from '../domain/plan-attention.ts';
import type { FindingProposal } from '../domain/finding-proposal.ts';
import type {
  PlanDraft,
  PlanSuggestion,
  ProposalDecision,
  UsedSuggestion,
} from '../domain/plan-suggestions.ts';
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

// The audit and what tells how its plan is going, read together for many audits at once.
export interface AuditOverviewRecord extends AuditRecord, Omit<PlanToAttend, 'completedSteps'> {
  leadUserId: string;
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

export interface SuggestionDecision {
  suggestionId: string;
  decision: ProposalDecision;
  // The id of its activity entry: recording it again leaves one.
  entryId: string;
  decidedBy: string;
}

export interface PlanProposalRecord {
  id: string;
  requestedBy: string;
  suggestions: readonly PlanSuggestion[];
  uncoveredCodes: readonly string[];
  discarded: number;
  decisions: readonly SuggestionDecision[];
}

export interface AuditPlanState {
  plan: AuditPlanRecord | null;
  chosenCodes: readonly string[];
  completedSteps: number;
  // The last one: the earlier ones can no longer be decided.
  proposal: PlanProposalRecord | null;
}

export interface PlanDocumentFile {
  objectKey: string;
  sha256: string;
  sizeBytes: number;
}

export interface PlanDocumentRecord extends PlanDocumentFile {
  id: string;
  // approved: the one the app made. signed: one that was uploaded afterwards.
  kind: 'approved' | 'signed';
  signatures: readonly PlanSigner[];
  addedBy: string;
  createdAt: Date;
}

// What the approved document was made with. null: the norm was no longer in force.
export interface PlanSourceVersions {
  formVersionId: string;
  regulationVersions: Readonly<Record<string, string | null>>;
}

export interface PlanVersionRecord {
  id: string;
  version: number;
  approval:
    | (PlanSourceVersions & {
        id: string;
        planRevision: number;
        approvedBy: string;
        approvedAt: Date;
      })
    | null;
  annulment: { reason: string; annulledBy: string; annulledAt: Date } | null;
  // The last one first.
  documents: readonly PlanDocumentRecord[];
}

export interface NewPlanApproval extends PlanSourceVersions {
  id: string;
  planId: string;
  approvedBy: string;
  document: PlanDocumentFile & { id: string; signatures: readonly PlanSigner[] };
}

export type PlanChangeWithDecisions = PlanChange & {
  decisions: readonly (UsedSuggestion & { entryId: string })[];
};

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
  // Like listVisible. The plan and the norms come only while it is not approved; the signatures,
  // once it is.
  listOverview(
    entityId: string,
    userId: string,
    includeAll: boolean,
    limit: number,
  ): Promise<AuditOverviewRecord[]>;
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
      completedSteps: number,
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
  // what the last one left. Answers the plan as it stays, written only when it changed, and the
  // last proposal with the decisions, all of it in one transaction.
  updatePlan<R extends { ok: false }>(
    entityId: string,
    auditId: string,
    change: { planId: string; changeId: string; userId: string },
    decide: (state: AuditPlanState) => { ok: true; value: PlanChangeWithDecisions } | R,
  ): Promise<
    | {
        ok: true;
        value: {
          changed: boolean;
          plan: AuditPlanRecord | null;
          proposal: PlanProposalRecord | null;
        };
      }
    | { ok: false; error: 'not_found' }
    | R
  >;
  // Every version of the plan, the last one first.
  findPlanVersions(entityId: string, auditId: string): Promise<PlanVersionRecord[]>;
  // The approval, its document and how many steps are completed, in one transaction or none of them.
  // It waits like updatePlan: decide sees what the last change left.
  approvePlan<R extends { ok: false }>(
    entityId: string,
    auditId: string,
    approval: NewPlanApproval,
    decide: (state: Omit<AuditPlanState, 'proposal'>) => { ok: true; value: number } | R,
  ): Promise<{ ok: true; value: undefined } | { ok: false; error: 'not_found' } | R>;
  // Annuls the last version and writes the next one with the same content, in one transaction.
  startPlanVersion<E extends string>(
    entityId: string,
    auditId: string,
    next: { planId: string; userId: string },
    decide: (completedSteps: number) => Result<{ reason: string; completedSteps: number }, E>,
  ): Promise<Result<{ previousPlanId: string }, E | 'not_found'>>;
  // Waits too, so no document is added to a plan being annulled. Idempotent by document id.
  addSignedDocument<E extends string>(
    entityId: string,
    auditId: string,
    document: PlanDocumentFile & { id: string; planId: string; addedBy: string },
    decide: (version: PlanVersionRecord | undefined) => Result<undefined, E>,
  ): Promise<Result<undefined, E | 'not_found'>>;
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

export interface ChecklistItemRecord extends ChecklistItem {
  createdBy: string;
  updatedBy: string;
  updatedAt: Date;
  // The id of the activity entry of its last change; until there is one, its own id.
  lastChangeId: string;
}

// Apart from AuditRepository, but its changes wait on the same audit: decide sees what the last
// change to the plan, the steps or the checklist left, and a refusal writes nothing. An item that
// was removed, or of another audit, is not_found.
export interface ChecklistRepository {
  // Without the removed ones, by phase and in the order of each.
  list(entityId: string, auditId: string): Promise<ChecklistItemRecord[]>;
  // At the end of its phase. Idempotent by id, and decide is not asked again: a repeat answers who
  // added it, even if it was removed since.
  add<E extends string>(
    entityId: string,
    auditId: string,
    item: { itemId: string; userId: string },
    decide: (state: ChecklistState & { itemCount: number }) => Result<ChecklistItemContent, E>,
  ): Promise<Result<{ createdBy: string }, E | 'not_found'>>;
  // Answers the item as it stays, written only when it changed. In another phase it goes last.
  update<E extends string>(
    entityId: string,
    auditId: string,
    change: { itemId: string; changeId: string; userId: string },
    decide: (current: ChecklistItem, state: ChecklistState) => Result<ItemChange, E>,
  ): Promise<Result<ChecklistItemRecord, E | 'not_found'>>;
  // decide gets the ids of the phase of the item and answers them in their new order.
  move<E extends string>(
    entityId: string,
    auditId: string,
    itemId: string,
    decide: (ids: readonly string[], state: ChecklistState) => Result<readonly string[], E>,
  ): Promise<Result<undefined, E | 'not_found'>>;
  // The row stays. Removing twice answers the first removal.
  remove<E extends string>(
    entityId: string,
    auditId: string,
    removal: { itemId: string; changeId: string; userId: string },
    decide: (state: ChecklistState) => Result<undefined, E>,
  ): Promise<Result<{ removedBy: string; changeId: string }, E | 'not_found'>>;
}

// Where the PDF of each plan is kept, never to be overwritten. Both throw when the storage does not
// answer, and get also when the file is not the one that was kept.
export interface AuditPlanDocuments {
  put(
    document: { entityId: string; auditId: string; planId: string; documentId: string },
    bytes: Uint8Array,
  ): Promise<PlanDocumentFile>;
  get(file: Pick<PlanDocumentFile, 'objectKey' | 'sha256'>): Promise<Uint8Array>;
}

export type NewAnnualPlanVersion = Omit<AnnualPlanVersion, 'version' | 'uploadedAt' | 'annulment'>;

// Apart from the audits, which the annual plan never touches. Append-only, and the changes to a
// year wait for each other.
export interface AnnualAuditPlanRepository {
  // Every version of every year, the annulled ones too, in no particular order.
  list(entityId: string): Promise<AnnualPlanVersion[]>;
  find(entityId: string, versionId: string): Promise<AnnualPlanVersion | null>;
  // Gives it the next number of its year. Idempotent by id: a repeat keeps the first one.
  save(entityId: string, version: NewAnnualPlanVersion): Promise<void>;
  // false: it is no longer the last live one, or somebody annulled it first.
  saveAnnulment(entityId: string, annulment: NewAnnualPlanAnnulment): Promise<boolean>;
}

type AnnualPlanFile = Pick<AnnualPlanVersion, 'objectKey' | 'sha256' | 'sizeBytes'>;

// Like AuditPlanDocuments: never overwritten, and what comes back is what was kept.
export interface AnnualAuditPlanFiles {
  put(file: { entityId: string; versionId: string }, bytes: Uint8Array): Promise<AnnualPlanFile>;
  get(file: Pick<AnnualPlanFile, 'objectKey' | 'sha256'>): Promise<Uint8Array>;
}

export interface NewPlanProposal extends Omit<PlanProposalRecord, 'decisions'> {
  entityId: string;
  auditId: string;
  planId: string;
  // The one the model read.
  planRevision: number;
  model: string;
  promptVersion: string;
}

// Append-only: neither a proposal nor a decision ever changes.
export interface AuditPlanProposals {
  // Idempotent by id: a repeat keeps the first one.
  save(proposal: NewPlanProposal): Promise<void>;
  find(entityId: string, auditId: string, proposalId: string): Promise<PlanProposalRecord | null>;
  latest(entityId: string, auditId: string): Promise<PlanProposalRecord | null>;
  countSince(entityId: string, auditId: string, since: Date): Promise<number>;
  // Of the last proposal, and waiting for who is saving the plan. Rejecting twice answers the
  // first rejection.
  reject(
    entityId: string,
    auditId: string,
    rejection: { suggestionId: string; entryId: string; userId: string },
  ): Promise<
    Result<
      { proposalId: string; rejection: SuggestionDecision },
      'not_found' | 'suggestion_decided'
    >
  >;
}

export interface PlanAdviceRequest {
  title: string;
  objective: string;
  scope: string;
  auditedArea: string;
  auditedProcess: string;
  // How many, never who.
  team: { leadAuditors: number; auditors: number; assistants: number };
  // Opaque refs: the model can only cite what it was given.
  passages: { ref: string; heading: string; leadIn?: string; text: string }[];
}

export type PlanAdviceFailure = 'quota_exhausted' | 'unavailable' | 'invalid_output';

// Writes a draft nobody has checked yet: reviewDraft decides what of it can be shown.
export interface PlanAdvisor {
  suggest(
    request: PlanAdviceRequest,
  ): Promise<Result<{ draft: PlanDraft; model: string; promptVersion: string }, PlanAdviceFailure>>;
}

export interface AuditActivity {
  id: string;
  entityId: string;
  recordedBy: string;
  origin: 'user' | 'ai';
  action:
    | 'audits:audit:created'
    | 'audits:audit:lead_changed'
    | 'audits:audit:regulations_updated'
    | 'audits:audit:plan_updated'
    | 'audits:audit:plan_downloaded'
    | 'audits:plan_proposal:created'
    | `audits:plan_suggestion:${ProposalDecision}`
    | 'audits:plan:approved'
    | 'audits:plan:signed_document_added'
    | 'audits:plan:version_started'
    | 'audits:checklist_item:added'
    | 'audits:checklist_item:updated'
    | 'audits:checklist_item:removed'
    | 'audits:checklist:downloaded'
    | 'audits:participant:added'
    | 'audits:participant:removed'
    | 'audits:annual_plan:registered'
    | 'audits:annual_plan:annulled';
  subject: { type: 'audit' | 'annual_audit_plan_version'; id: string };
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
  // The text in force.
  versionId: string;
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

export interface RegulationPassage {
  passageId: string;
  versionId: string;
  documentCode: string;
  // Where it sits inside the norm; citation also names the norm.
  location: string;
  citation: string;
  // The title of its article or section, which its text does not repeat.
  heading: string;
  // Only for the item of a list: what opens it, where the obligation often is.
  leadIn?: string;
  text: string;
}

export interface RegulationPassagesRequest {
  query: string;
  asOf: string;
  codes: readonly string[];
  perNorm: number;
}

// Consumer port of the regulations module, as if it crossed the network: plain DTO, few calls.
// The search covers the codes given and every document of the entity; the passages, only the codes.
export interface AuditRegulations {
  listAvailable(filters: { asOf: string }): Promise<AvailableRegulation[]>;
  search(request: RegulationSearchRequest): Promise<Result<RegulationSearchAnswer, 'unavailable'>>;
  // The closest to the query of each norm, in the order of the codes.
  findPassages(
    request: RegulationPassagesRequest,
  ): Promise<Result<RegulationPassage[], 'unavailable' | 'quota_exhausted'>>;
}

export type AuditFormOutput = 'docx' | 'pdf';

export interface AuditFormRequest {
  entityId: string;
  code: string;
  pinnedVersionId: string | null;
  // The day the audit was created, as YYYY-MM-DD.
  createdOn: string;
}

// signatureFields: the boxes of this design where a signature can be drawn.
export type AuditFormInUse = { signatureFields: string[] } & (
  { source: 'official'; versionId: string; formVersion: string } | { source: 'provisional' }
);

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
    request: AuditFormRequest & {
      values: AuditFormValues;
      // By field; one the design has no box for is left out.
      signatures?: Readonly<Record<string, DrawnSignature>>;
      output: AuditFormOutput;
    },
  ): Promise<Result<{ bytes: Uint8Array; form: AuditFormInUse }, AuditFormFailure>>;
}
