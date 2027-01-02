import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { AuditProps } from '../../domain/audit.ts';
import type { AuditParticipant } from '../../domain/audit-participant.ts';
import { codesInCriteria, isPlanApproved } from '../../domain/audit-plan.ts';
import type { PlanDraft } from '../../domain/plan-suggestions.ts';
import type { AuditRegulationSelection } from '../../domain/audit-regulations.ts';
import type { AuditActor } from '../actor.ts';
import { createAudit } from '../create-audit.ts';
import type {
  AuditAccessPolicy,
  AuditActivity,
  AuditActivityLog,
  AuditForms,
  AuditPlanDocuments,
  AuditPlanProposals,
  AuditPlanRecord,
  AuditRegulations,
  AuditRecord,
  AuditRepository,
  AuditTeamDirectory,
  AvailableRegulation,
  ChecklistRepository,
  NewPlanProposal,
  PlanAdviceFailure,
  PlanAdviceRequest,
  PlanAdvisor,
  PlanProposalRecord,
  PlanVersionRecord,
  RegulationPassagesRequest,
  RegulationSearchRequest,
  SuggestionDecision,
} from '../ports.ts';
import { testPlanDraft } from './test-plan-draft.ts';
import { createInMemoryAuditForms, type InMemoryAuditForms } from './in-memory-audit-forms.ts';
import { createInMemoryChecklists, type StoredChecklistItem } from './in-memory-checklists.ts';
import {
  createInMemoryPlanDocuments,
  type InMemoryPlanDocuments,
} from './in-memory-plan-documents.ts';
import type { AuditRegulationsFixture } from './audit-regulations-contract.ts';

// The national norms in force and the entity documents the fake knows, as the contract expects.
export const inMemoryRegulationsFixture: AuditRegulationsFixture = {
  asOf: '2026-12-12',
  entityId: '0190f3c1-0000-7000-8000-00000000000a',
  otherEntityId: '0190f3c1-0000-7000-8000-00000000000b',
  chosen: { code: 'LEY-87-1993', title: 'Ley 87 de 1993' },
  notChosen: { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
  entityDocumentCode: 'PR-EM-01',
  query: 'funciones de la oficina de control interno',
  referenceToNotChosen: 'artículo 9 de la Ley 1474 de 2011',
};

const versionOf = (code: string) => `version-${code}`;

const availableRegulations: AvailableRegulation[] = [
  { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' },
  inMemoryRegulationsFixture.notChosen,
  inMemoryRegulationsFixture.chosen,
].map((r) => ({ ...r, versionId: versionOf(r.code) }));

export interface InMemoryAuditRegulations {
  regulations: AuditRegulations;
  store: {
    searches: RegulationSearchRequest[];
    availableAsOf: string[];
    // Codes no longer in force.
    retired: Set<string>;
    down: boolean;
    passageRequests: RegulationPassagesRequest[];
    passagesFail: 'unavailable' | 'quota_exhausted' | undefined;
  };
}

// Answers like the regulations module: none chosen is "no source" before any search, a reference
// to a norm not chosen is outside_selection, and an entity sees only its own documents.
export function createInMemoryAuditRegulations(): InMemoryAuditRegulations {
  const store: InMemoryAuditRegulations['store'] = {
    searches: [],
    availableAsOf: [],
    retired: new Set(),
    down: false,
    passageRequests: [],
    passagesFail: undefined,
  };
  const fixture = inMemoryRegulationsFixture;
  const regulations: AuditRegulations = {
    listAvailable: ({ asOf }) => {
      store.availableAsOf.push(asOf);
      return Promise.resolve(availableRegulations.filter((r) => !store.retired.has(r.code)));
    },
    search: (request) => {
      if (store.down) return Promise.resolve(err('unavailable'));
      store.searches.push(request);
      const noSource = (reason: string) =>
        ok({ outcome: 'no_source' as const, reason, explanation: `Sin fuente: ${reason}.` });
      if (request.codes.length === 0) return Promise.resolve(noSource('none_selected'));
      const named = availableRegulations.find((r) => request.query.includes(r.title));
      if (named && !request.codes.includes(named.code)) {
        return Promise.resolve(noSource('outside_selection'));
      }
      const national = availableRegulations.filter((r) => request.codes.includes(r.code));
      const own = request.entityId === fixture.entityId ? [fixture.entityDocumentCode] : [];
      const sources = [
        ...own.map((code) => ({ code, title: `Procedimiento ${code}` })),
        ...national,
      ].map((r, i) => ({
        documentCode: r.code,
        documentTitle: r.title,
        citation: `${r.code}, art. 1`,
        quote: 'Texto citado',
        similarity: 0.9 - i * 0.01,
      }));
      return Promise.resolve(ok({ outcome: 'source' as const, sources }));
    },
    findPassages: (request) => {
      store.passageRequests.push(request);
      if (store.passagesFail) return Promise.resolve(err(store.passagesFail));
      return Promise.resolve(
        ok(
          request.codes.flatMap((code) =>
            availableRegulations
              .filter((r) => r.code === code && !store.retired.has(code))
              .map(({ title }) => ({
                passageId: `passage-${code}`,
                versionId: versionOf(code),
                documentCode: code,
                location: 'art. 12, lit. e)',
                citation: `${title}, art. 12, lit. e)`,
                heading: `${title} — Artículo 12. Funciones`,
                leadIn: 'Serán funciones del auditor interno las siguientes:',
                text: 'e) Velar por el cumplimiento de las leyes, normas y políticas de la organización;',
              })),
          ),
        ),
      );
    },
  };
  return { regulations, store };
}

export type FakePlanAdvisor = PlanAdvisor & {
  requests: PlanAdviceRequest[];
  draft: PlanDraft;
  failure: PlanAdviceFailure | undefined;
  model: string;
};

export function createFakePlanAdvisor(): FakePlanAdvisor {
  const advisor: FakePlanAdvisor = {
    requests: [],
    draft: testPlanDraft,
    failure: undefined,
    model: 'fake-model',
    suggest: (request) => {
      advisor.requests.push(request);
      return Promise.resolve(
        advisor.failure
          ? err(advisor.failure)
          : ok({ draft: advisor.draft, model: advisor.model, promptVersion: 'fake-prompt-v1' }),
      );
    },
  };
  return advisor;
}

export interface InMemoryAudits {
  store: {
    audits: (AuditProps & { createdAt: Date; completedSteps: number })[];
    participants: AuditParticipant[];
    activityEntries: AuditActivity[];
    users: { entityId: string; userId: string }[];
    // The platform team as this module sees it.
    members: {
      entityId: string;
      userId: string;
      displayName: string;
      canEdit: boolean;
      active: boolean;
    }[];
    selections: (AuditRegulationSelection & { entityId: string })[];
    plans: (AuditPlanRecord & { entityId: string; auditId: string })[];
    // The approved ones, annulled later or not.
    planVersions: (PlanVersionRecord & { entityId: string; auditId: string })[];
    formVersions: { entityId: string; auditId: string; formCode: string; versionId: string }[];
    proposals: (NewPlanProposal & { createdAt: Date })[];
    decisions: (SuggestionDecision & { entityId: string; proposalId: string })[];
    checklistItems: StoredChecklistItem[];
  };
  checklists: ChecklistRepository;
  proposals: AuditPlanProposals;
  advisor: FakePlanAdvisor;
  backupAdvisor?: FakePlanAdvisor;
  dayStart: () => Date;
  forms: AuditForms;
  formsFake: InMemoryAuditForms;
  planDocuments: AuditPlanDocuments;
  planDocumentsFake: InMemoryPlanDocuments;
  dayOf: (instant: Date) => string;
  regulationsStore: InMemoryAuditRegulations['store'];
  audits: AuditRepository;
  team: AuditTeamDirectory;
  disableMember: (userId: string) => void;
  activityLog: AuditActivityLog;
  policy: AuditAccessPolicy;
  regulations: AuditRegulations;
  today: () => string;
}

// Behaves like the adapters: reads are scoped to the entity and to the participant, writes are
// idempotent by id, and an entry must be recorded by a user of its entity (the platform's FK).
export function createInMemoryAudits(
  options: { now: () => Date } = { now: () => new Date() },
): InMemoryAudits {
  const store: InMemoryAudits['store'] = {
    audits: [],
    participants: [],
    activityEntries: [],
    users: [],
    members: [],
    selections: [],
    plans: [],
    planVersions: [],
    formVersions: [],
    proposals: [],
    decisions: [],
    checklistItems: [],
  };

  const partOf = (entityId: string, auditId: string, userId: string) =>
    store.participants.find(
      (p) => p.entityId === entityId && p.auditId === auditId && p.userId === userId,
    );
  const visibleTo = (entityId: string, userId: string, includeAll: boolean): AuditRecord[] =>
    store.audits
      .filter((a) => a.entityId === entityId)
      .flatMap(({ id, title, type, createdAt, completedSteps }) => {
        const role = partOf(entityId, id, userId)?.role ?? null;
        return role === null && !includeAll
          ? []
          : [{ id, title, type, role, createdAt, completedSteps }];
      });

  const selectionOf = (entityId: string, auditId: string) =>
    store.selections.find((s) => s.entityId === entityId && s.auditId === auditId)?.regulations ??
    [];

  const auditOf = (entityId: string, auditId: string) =>
    store.audits.find((a) => a.entityId === entityId && a.id === auditId);

  const planOf = (entityId: string, auditId: string) =>
    store.plans.findLast((p) => p.entityId === entityId && p.auditId === auditId);
  const recordOf = (
    plan: InMemoryAudits['store']['plans'][number] | undefined,
  ): AuditPlanRecord | null => {
    if (!plan) return null;
    const { id, version, revision, content, updatedBy, updatedAt, lastChangeId } = plan;
    return { id, version, revision, content, updatedBy, updatedAt, lastChangeId };
  };

  const planVersionsOf = (entityId: string, auditId: string): PlanVersionRecord[] =>
    store.plans
      .filter((p) => p.entityId === entityId && p.auditId === auditId)
      .map(({ id, version }) => {
        const approved = store.planVersions.find((v) => v.id === id);
        return {
          id,
          version,
          approval: approved?.approval ?? null,
          annulment: approved?.annulment ?? null,
          documents: approved?.documents.toReversed() ?? [],
        };
      })
      .reverse();
  const replaceVersion = (planId: string, changes: Partial<PlanVersionRecord>) => {
    store.planVersions = store.planVersions.map((v) =>
      v.id === planId ? { ...v, ...changes } : v,
    );
  };

  const proposalsOf = (entityId: string, auditId: string) =>
    store.proposals.filter((p) => p.entityId === entityId && p.auditId === auditId);
  const proposalRecordOf = (proposal: NewPlanProposal | undefined): PlanProposalRecord | null => {
    if (!proposal) return null;
    const { id, requestedBy, suggestions, uncoveredCodes, discarded } = proposal;
    const decisions = store.decisions
      .filter((d) => d.proposalId === id)
      .map(({ suggestionId, decision, entryId, decidedBy }) => ({
        suggestionId,
        decision,
        entryId,
        decidedBy,
      }));
    return { id, requestedBy, suggestions, uncoveredCodes, discarded, decisions };
  };
  const latestProposal = (entityId: string, auditId: string) =>
    proposalRecordOf(proposalsOf(entityId, auditId).at(-1));

  const proposals: AuditPlanProposals = {
    save: (proposal) => {
      if (!store.proposals.some((p) => p.id === proposal.id)) {
        store.proposals.push({ ...proposal, createdAt: options.now() });
      }
      return Promise.resolve();
    },
    find: (entityId, auditId, proposalId) =>
      Promise.resolve(
        proposalRecordOf(proposalsOf(entityId, auditId).find((p) => p.id === proposalId)),
      ),
    latest: (entityId, auditId) => Promise.resolve(latestProposal(entityId, auditId)),
    countSince: (entityId, auditId, since) =>
      Promise.resolve(proposalsOf(entityId, auditId).filter((p) => p.createdAt >= since).length),
    reject: (entityId, auditId, { suggestionId, entryId, userId }) => {
      const proposal = latestProposal(entityId, auditId);
      if (!proposal?.suggestions.some((s) => s.id === suggestionId)) {
        return Promise.resolve(err('not_found'));
      }
      const proposalId = proposal.id;
      const decided = proposal.decisions.find((d) => d.suggestionId === suggestionId);
      if (decided) {
        return Promise.resolve(
          decided.decision === 'rejected'
            ? ok({ proposalId, rejection: decided })
            : err('suggestion_decided'),
        );
      }
      const rejection = { suggestionId, decision: 'rejected', entryId, decidedBy: userId } as const;
      store.decisions.push({ ...rejection, entityId, proposalId });
      return Promise.resolve(ok({ proposalId, rejection }));
    },
  };

  const listVisible = (entityId: string, userId: string, includeAll: boolean, limit: number) =>
    visibleTo(entityId, userId, includeAll)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);

  const audits: AuditRepository = {
    create: (audit, lead) => {
      if (!store.audits.some((a) => a.entityId === audit.entityId && a.id === audit.id)) {
        const { id, entityId, title, type } = audit;
        store.audits.push({
          id,
          entityId,
          title,
          type,
          createdAt: options.now(),
          completedSteps: 0,
        });
        store.participants.push(lead);
      }
      return Promise.resolve();
    },
    findVisible: (entityId, auditId, userId, includeAll) =>
      Promise.resolve(
        visibleTo(entityId, userId, includeAll).find((v) => v.id === auditId) ?? null,
      ),
    listVisible: (...args) => Promise.resolve(listVisible(...args)),
    listOverview: (entityId, ...args) =>
      Promise.resolve(
        listVisible(entityId, ...args).map((audit) => {
          const approved = isPlanApproved(audit.completedSteps);
          const plan = planOf(entityId, audit.id);
          const documents = planVersionsOf(entityId, audit.id)[0]?.documents ?? [];
          const lead = store.participants.find(
            (p) => p.auditId === audit.id && p.role === 'lead_auditor',
          );
          if (!lead) throw new Error('Audit without a lead');
          return {
            ...audit,
            leadUserId: lead.userId,
            plan: !approved && plan ? { version: plan.version, content: plan.content } : null,
            chosenCodes: approved ? [] : selectionOf(entityId, audit.id).map((r) => r.code),
            drawn: approved ? documents.flatMap((d) => d.signatures) : [],
            hasSignedDocument: approved && documents.some((d) => d.kind === 'signed'),
          };
        }),
      ),
    listParticipants: (entityId, auditId) =>
      Promise.resolve(
        store.participants
          .filter((p) => p.entityId === entityId && p.auditId === auditId)
          .map(({ userId, role }) => ({ userId, role })),
      ),
    addParticipant: (participant) => {
      const { entityId, auditId, userId } = participant;
      if (partOf(entityId, auditId, userId)) return Promise.resolve(false);
      store.participants.push(participant);
      return Promise.resolve(true);
    },
    removeParticipant: (entityId, auditId, userId) => {
      const part = partOf(entityId, auditId, userId);
      const found = part?.role === 'lead_auditor' ? undefined : part;
      store.participants = store.participants.filter((p) => p !== found);
      return Promise.resolve(found !== undefined);
    },
    assignLead: (lead) => {
      const { entityId, auditId, userId } = lead;
      const current = store.participants.find(
        (p) => p.entityId === entityId && p.auditId === auditId && p.role === 'lead_auditor',
      );
      if (!current || current.userId === userId) return Promise.resolve(null);
      store.participants = store.participants
        .filter((p) => p !== partOf(entityId, auditId, userId))
        .map((p) => (p === current ? { ...p, role: 'auditor' as const } : p));
      store.participants.push(lead);
      return Promise.resolve({ previousLeadUserId: current.userId });
    },
    findSelection: (entityId, auditId) => Promise.resolve([...selectionOf(entityId, auditId)]),
    updateSelection: (entityId, auditId, decide) => {
      const steps = auditOf(entityId, auditId)?.completedSteps;
      if (steps === undefined) return Promise.resolve(err('not_found'));
      const current = selectionOf(entityId, auditId);
      const plan = planOf(entityId, auditId);
      const decided = decide(current, plan ? codesInCriteria(plan.content) : [], steps);
      if (!decided.ok) return Promise.resolve(decided);
      const { added, removed } = decided.value;
      if (added.length + removed.length === 0) return Promise.resolve(decided);
      const regulations = [...current.filter((r) => !removed.includes(r.code)), ...added].sort(
        (a, b) => (a.code < b.code ? -1 : 1),
      );
      store.selections = store.selections.filter(
        (s) => !(s.entityId === entityId && s.auditId === auditId),
      );
      store.selections.push({ entityId, auditId, regulations });
      return Promise.resolve(decided);
    },
    updateProgress: (entityId, auditId, decide) => {
      const audit = auditOf(entityId, auditId);
      if (!audit) return Promise.resolve(err('not_found'));
      const decided = decide(audit.completedSteps);
      if (decided.ok) audit.completedSteps = decided.value;
      return Promise.resolve(decided);
    },
    findPlan: (entityId, auditId) => Promise.resolve(recordOf(planOf(entityId, auditId))),
    updatePlan: (entityId, auditId, { planId, changeId, userId }, decide) => {
      const audit = auditOf(entityId, auditId);
      if (!audit) return Promise.resolve(err('not_found'));
      const current = planOf(entityId, auditId);
      const proposal = latestProposal(entityId, auditId);
      const decided = decide({
        plan: recordOf(current),
        chosenCodes: selectionOf(entityId, auditId).map((r) => r.code),
        completedSteps: audit.completedSteps,
        proposal,
      });
      if (!decided.ok) return Promise.resolve(decided);
      const { changed, revision, content, decisions } = decided.value;
      if (proposal) {
        store.decisions.push(
          ...decisions.map((d) => ({
            ...d,
            entityId,
            proposalId: proposal.id,
            decidedBy: userId,
          })),
        );
      }
      const answer = (plan: typeof current) =>
        Promise.resolve(
          ok({ changed, plan: recordOf(plan), proposal: latestProposal(entityId, auditId) }),
        );
      if (!changed) return answer(current);
      const saved = {
        entityId,
        auditId,
        id: current?.id ?? planId,
        version: current?.version ?? 1,
        revision,
        content,
        updatedBy: userId,
        updatedAt: options.now(),
        lastChangeId: changeId,
      };
      store.plans = [...store.plans.filter((p) => p !== current), saved];
      return answer(saved);
    },
    findPlanVersions: (entityId, auditId) => Promise.resolve(planVersionsOf(entityId, auditId)),
    approvePlan: (entityId, auditId, approval, decide) => {
      const audit = auditOf(entityId, auditId);
      if (!audit) return Promise.resolve(err('not_found'));
      const plan = planOf(entityId, auditId);
      const decided = decide({
        plan: recordOf(plan),
        chosenCodes: selectionOf(entityId, auditId).map((r) => r.code),
        completedSteps: audit.completedSteps,
      });
      if (!decided.ok) return Promise.resolve(decided);
      if (!plan) return Promise.reject(new Error('Approved without a plan'));
      const { id, approvedBy, formVersionId, regulationVersions, document } = approval;
      const at = options.now();
      audit.completedSteps = decided.value;
      store.planVersions.push({
        entityId,
        auditId,
        id: plan.id,
        version: plan.version,
        approval: {
          id,
          planRevision: plan.revision,
          approvedBy,
          approvedAt: at,
          formVersionId,
          regulationVersions,
        },
        annulment: null,
        documents: [{ ...document, kind: 'approved', addedBy: approvedBy, createdAt: at }],
      });
      return Promise.resolve(ok(undefined));
    },
    startPlanVersion: (entityId, auditId, { planId, userId }, decide) => {
      const audit = auditOf(entityId, auditId);
      if (!audit) return Promise.resolve(err('not_found'));
      const decided = decide(audit.completedSteps);
      if (!decided.ok) return Promise.resolve(decided);
      const plan = planOf(entityId, auditId);
      if (!plan) return Promise.reject(new Error('Annulled without a plan'));
      const at = options.now();
      audit.completedSteps = decided.value.completedSteps;
      replaceVersion(plan.id, {
        annulment: { reason: decided.value.reason, annulledBy: userId, annulledAt: at },
      });
      store.plans.push({
        ...plan,
        id: planId,
        version: plan.version + 1,
        revision: 1,
        updatedBy: userId,
        updatedAt: at,
        lastChangeId: planId,
      });
      return Promise.resolve(ok({ previousPlanId: plan.id }));
    },
    addSignedDocument: (entityId, auditId, { planId, ...document }, decide) => {
      const version = planVersionsOf(entityId, auditId).find((v) => v.id === planId);
      const decided = decide(version);
      if (!decided.ok) return Promise.resolve(decided);
      const kept = store.planVersions.find((v) => v.id === planId)?.documents ?? [];
      if (!kept.some((d) => d.id === document.id)) {
        const signed = { kind: 'signed', signatures: [], createdAt: options.now() } as const;
        replaceVersion(planId, { documents: [...kept, { ...document, ...signed }] });
      }
      return Promise.resolve(ok(undefined));
    },
    findFormVersion: (entityId, auditId, formCode) =>
      Promise.resolve(
        store.formVersions.find(
          (v) => v.entityId === entityId && v.auditId === auditId && v.formCode === formCode,
        )?.versionId ?? null,
      ),
    pinFormVersion: (entityId, auditId, formCode, versionId) => {
      store.formVersions = store.formVersions.filter(
        (v) => !(v.entityId === entityId && v.auditId === auditId && v.formCode === formCode),
      );
      store.formVersions.push({ entityId, auditId, formCode, versionId });
      return Promise.resolve();
    },
  };

  const activityLog: AuditActivityLog = {
    record: (entry) => {
      if (
        !store.users.some((u) => u.entityId === entry.entityId && u.userId === entry.recordedBy)
      ) {
        return Promise.reject(new Error('recorded_by is not a user of the entity'));
      }
      if (!store.activityEntries.some((e) => e.id === entry.id)) store.activityEntries.push(entry);
      return Promise.resolve();
    },
  };

  const policy: AuditAccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };

  const team: AuditTeamDirectory = {
    listActive: (entityId) =>
      Promise.resolve(
        store.members
          .filter((m) => m.entityId === entityId && m.active)
          .map(({ userId, displayName, canEdit }) => ({ userId, displayName, canEdit })),
      ),
  };

  const regulations = createInMemoryAuditRegulations();
  const today = () => inMemoryRegulationsFixture.asOf;
  const formsFake = createInMemoryAuditForms(today);
  const planDocumentsFake = createInMemoryPlanDocuments();
  return {
    team,
    disableMember: (userId) => {
      store.members = store.members.map((m) => (m.userId === userId ? { ...m, active: false } : m));
    },
    store,
    checklists: createInMemoryChecklists({
      store,
      now: options.now,
      stateOf: (entityId, auditId) => {
        const audit = auditOf(entityId, auditId);
        return (
          audit && {
            completedSteps: audit.completedSteps,
            criteria: planOf(entityId, auditId)?.content.criteria ?? [],
          }
        );
      },
    }),
    regulationsStore: regulations.store,
    audits,
    proposals,
    advisor: createFakePlanAdvisor(),
    // Midnight in Colombia, five hours behind UTC.
    dayStart: () => {
      const offset = 5 * 3_600_000;
      const day = 24 * 3_600_000;
      return new Date(Math.floor((options.now().getTime() - offset) / day) * day + offset);
    },
    activityLog,
    policy,
    regulations: regulations.regulations,
    forms: formsFake.forms,
    formsFake,
    planDocuments: planDocumentsFake.documents,
    planDocumentsFake,
    today,
    dayOf: (instant) => instant.toISOString().slice(0, 10),
  };
}

const assistantCapabilities = ['audits:access', 'audits:audit:read', 'audits:checklist:update'];
export const auditorCapabilities = [
  ...assistantCapabilities,
  'audits:audit:update',
  'audits:participant:assign',
];
const headCapabilities = [
  ...auditorCapabilities,
  'audits:audit:create',
  'audits:audit:read_all',
  'audits:audit:update_all',
  'audits:participant:assign_all',
  'audits:annual_plan:read',
  'audits:annual_plan:register',
  'audits:annual_plan:annul',
];

function plantMember(
  audits: InMemoryAudits,
  displayName: string,
  capabilities: string[],
  options: { entityId?: string },
): AuditActor {
  const user = { entityId: options.entityId ?? newId(), userId: newId() };
  audits.store.users.push(user);
  audits.store.members.push({
    ...user,
    displayName: `${displayName} ${String(audits.store.members.length + 1)}`,
    canEdit: capabilities.includes('audits:audit:update'),
    active: true,
  });
  return { ...user, capabilities, modules: ['audits'] };
}

export const plantAuditor = (audits: InMemoryAudits, options: { entityId?: string } = {}) =>
  plantMember(audits, 'Auditor', auditorCapabilities, options);

export const plantAssistant = (audits: InMemoryAudits, options: { entityId?: string } = {}) =>
  plantMember(audits, 'Auxiliar', assistantCapabilities, options);

export const plantHead = (audits: InMemoryAudits, options: { entityId?: string } = {}) =>
  plantMember(audits, 'Jefe', headCapabilities, options);

// An audit as it comes to exist: the head creates it and names its lead.
export async function plantAudit(
  audits: InMemoryAudits,
  { head, lead, title = 'Contratación' }: { head: AuditActor; lead: AuditActor; title?: string },
): Promise<string> {
  const created = await createAudit(audits, {
    actor: head,
    auditId: newId(),
    title,
    leadUserId: lead.userId,
  });
  if (!created.ok) throw new Error(created.error);
  return created.value.id;
}
