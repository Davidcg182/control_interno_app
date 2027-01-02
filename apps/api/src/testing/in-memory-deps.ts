import {
  addAuditParticipant,
  addChecklistItem,
  changeChecklistItem,
  downloadChecklist,
  getChecklist,
  getChecklistForm,
  moveChecklistItem,
  removeChecklistItem,
  addSignedPlanDocument,
  annulAnnualAuditPlan,
  approveAuditPlan,
  assignAuditLead,
  createAudit,
  downloadAnnualAuditPlan,
  downloadAuditPlan,
  downloadPlanDocument,
  getAudit,
  getAuditPlan,
  getAuditPlanForm,
  getPlanSuggestions,
  rejectPlanSuggestion,
  startPlanVersion,
  suggestAuditPlan,
  getAuditRegulations,
  listAnnualAuditPlans,
  listAuditParticipants,
  getAuditOverview,
  listAudits,
  listLeadCandidates,
  registerAnnualAuditPlan,
  removeAuditParticipant,
  changeAuditRegulations,
  saveAuditPlan,
} from '@app/audits/application';
import {
  createFakePlanAdvisor,
  createInMemoryAnnualAuditPlans,
  createInMemoryAudits,
} from '@app/audits/application/testing';
import {
  acceptInvitation,
  type AccessPolicy,
  annulFormTemplateVersion,
  changeMemberRole,
  claimIdempotencyKey,
  completeReminder,
  endSession,
  getBaseForm,
  getReminder,
  inspectFormDesign,
  inviteHead,
  inviteMember,
  inviteTenant,
  listActiveMembers,
  listEntities,
  listEntityNames,
  listFormTemplates,
  listReminderNotices,
  listTeam,
  type IdentityAccounts,
  type Mailer,
  recordActivity,
  registerFormTemplateVersion,
  resendHeadInvitation,
  resendInvitation,
  resumeSession,
  revokeHeadInvitation,
  revokeInvitation,
  scheduleReminder,
  setEntityStatus,
  setMemberStatus,
  startSession,
} from '@app/platform/application';
import {
  createFakeIdentityAccounts,
  createFakeMailer,
  createInMemoryFormTemplates,
  type InMemoryPlatform,
  testCatalogs,
  testMailContext,
  testRoleTemplates,
} from '@app/platform/application/testing';
import {
  addCorpusSource,
  annulEntityDocumentEvent,
  approveCorpusVersion,
  cancelEntityRequests,
  cancelRegulationRequest,
  compareCorpusVersion,
  createRegulationRequest,
  dismissCorpusVersion,
  getCorpusOverview,
  listEntityDocuments,
  listPendingRegulationRequests,
  listRegulationRequests,
  listRegulationsInForce,
  reactivateCorpusSource,
  registerEntityDocument,
  requestIngestion,
  resolveRegulationRequest,
  retireCorpusSource,
  retireEntityDocument,
} from '@app/regulations/application';
import { createInMemoryRegulations } from '@app/regulations/application/testing';
import type { AppDeps } from '../app.ts';
import {
  auditTeamDirectoryOf,
  entityTimeZone,
  pendingEntityRequestsOf,
  regulationsEntityNamesOf,
  reminderSubjectsOf,
} from '../composition-root.ts';
import { todayIn } from '../today-in.ts';

// Wires the in-memory fakes the way composition-root.ts wires the adapters.
export function inMemoryDeps(
  platform: InMemoryPlatform,
  now: () => Date,
  mailer: Mailer = createFakeMailer().mailer,
  accounts: IdentityAccounts = createFakeIdentityAccounts().accounts,
) {
  const sessionDeps = { ...platform, catalogs: testCatalogs, now };
  const accessPolicy: AccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };
  const fakeAudits = createInMemoryAudits({ now });
  const auditDeps = {
    audits: fakeAudits.audits,
    activityLog: {
      record: (entry) => recordActivity({ activityLog: platform.activityLog }, entry),
    },
    policy: accessPolicy,
    regulations: fakeAudits.regulations,
    team: auditTeamDirectoryOf({
      listActiveMembers: (input) =>
        listActiveMembers({ ...platform, catalogs: testCatalogs }, input),
    }),
    today: fakeAudits.today,
  } satisfies Parameters<typeof changeAuditRegulations>[0] &
    Parameters<typeof addAuditParticipant>[0];
  const auditPlanDeps = {
    ...auditDeps,
    checklists: fakeAudits.checklists,
    forms: fakeAudits.forms,
    planDocuments: fakeAudits.planDocuments,
    dayOf: fakeAudits.dayOf,
    proposals: fakeAudits.proposals,
    advisor: fakeAudits.advisor,
    get backupAdvisor() {
      return fakeAudits.backupAdvisor;
    },
    dayStart: fakeAudits.dayStart,
  };
  const annualPlansFake = createInMemoryAnnualAuditPlans(now);
  const annualPlanDeps = {
    ...auditDeps,
    annualPlans: annualPlansFake.annualPlans,
    annualPlanFiles: annualPlansFake.annualPlanFiles,
    today: todayIn(entityTimeZone, now),
  };
  const auditUseCases = {
    claimIdempotencyKey: (input) => claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
    createAudit: (input) => createAudit(auditDeps, input),
    getAudit: (input) => getAudit(auditDeps, input),
    listAudits: (input) => listAudits(auditDeps, input),
    getAuditOverview: (input) => getAuditOverview(auditDeps, input),
    assignAuditLead: (input) => assignAuditLead(auditDeps, input),
    listLeadCandidates: (input) => listLeadCandidates(auditDeps, input),
    listAuditParticipants: (input) => listAuditParticipants(auditDeps, input),
    addAuditParticipant: (input) => addAuditParticipant(auditDeps, input),
    removeAuditParticipant: (input) => removeAuditParticipant(auditDeps, input),
    getAuditRegulations: (input) => getAuditRegulations(auditDeps, input),
    changeAuditRegulations: (input) => changeAuditRegulations(auditDeps, input),
  } satisfies AppDeps['audits'];
  const regulations = createInMemoryRegulations();
  const regulationDeps = {
    ...regulations.deps,
    activityLog: {
      record: (entry) => recordActivity({ activityLog: platform.activityLog }, entry),
    },
    entityNames: regulationsEntityNamesOf({
      entityNames: (input) => listEntityNames(platform, input),
    }),
    policy: accessPolicy,
    today: () => '2026-12-09',
  } satisfies Parameters<typeof requestIngestion>[0] &
    Parameters<typeof getCorpusOverview>[0] &
    Parameters<typeof listPendingRegulationRequests>[0];
  const reminderDeps = {
    reminders: platform.reminders,
    subjects: reminderSubjectsOf(auditUseCases),
    today: todayIn(entityTimeZone, now),
  };
  const teamDeps = {
    ...platform,
    catalogs: testCatalogs,
    policy: accessPolicy,
    accounts,
    mail: { mailer, ...testMailContext },
    now,
  };
  const formTemplates = createInMemoryFormTemplates();
  const formDeps = {
    templates: formTemplates.repository,
    designs: formTemplates.designs,
    inspector: formTemplates.inspector,
    definitions: formTemplates.definitions,
    activityLog: platform.activityLog,
    policy: accessPolicy,
    today: () => '2026-12-09',
  };
  const operatorDeps = {
    ...teamDeps,
    defaultRoles: testRoleTemplates,
    requests: pendingEntityRequestsOf({
      cancelEntityRequests: (input) => cancelEntityRequests(regulationDeps, input),
    }),
  };
  const deps = {
    operator: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      listEntities: (input) => listEntities(teamDeps, input),
      inviteTenant: (input) => inviteTenant(operatorDeps, input),
      inviteHead: (input) => inviteHead(teamDeps, input),
      resendHeadInvitation: (input) => resendHeadInvitation(teamDeps, input),
      revokeHeadInvitation: (input) => revokeHeadInvitation(teamDeps, input),
      setEntityStatus: (input) => setEntityStatus(operatorDeps, input),
    },
    formTemplates: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      getBaseForm: (input) => getBaseForm(formDeps, input),
      listFormTemplates: (input) => listFormTemplates(formDeps, input),
      inspectFormDesign: (input) => inspectFormDesign(formDeps, input),
      registerFormTemplateVersion: (input) => registerFormTemplateVersion(formDeps, input),
      annulFormTemplateVersion: (input) => annulFormTemplateVersion(formDeps, input),
    },
    regulations: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      getCorpusOverview: (input) => getCorpusOverview(regulationDeps, input),
      compareCorpusVersion: (input) => compareCorpusVersion(regulationDeps, input),
      addCorpusSource: (input) => addCorpusSource(regulationDeps, input),
      requestIngestion: (input) => requestIngestion(regulationDeps, input),
      approveCorpusVersion: (input) => approveCorpusVersion(regulationDeps, input),
      dismissCorpusVersion: (input) => dismissCorpusVersion(regulationDeps, input),
      retireCorpusSource: (input) => retireCorpusSource(regulationDeps, input),
      reactivateCorpusSource: (input) => reactivateCorpusSource(regulationDeps, input),
      listRegulationsInForce: (input) => listRegulationsInForce(regulationDeps, input),
      createRegulationRequest: (input) => createRegulationRequest(regulationDeps, input),
      cancelRegulationRequest: (input) => cancelRegulationRequest(regulationDeps, input),
      listRegulationRequests: (input) => listRegulationRequests(regulationDeps, input),
      listPendingRegulationRequests: (input) =>
        listPendingRegulationRequests(regulationDeps, input),
      resolveRegulationRequest: (input) => resolveRegulationRequest(regulationDeps, input),
    },
    documents: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      listEntityDocuments: (input) => listEntityDocuments(regulationDeps, input),
      registerEntityDocument: (input) => registerEntityDocument(regulationDeps, input),
      retireEntityDocument: (input) => retireEntityDocument(regulationDeps, input),
      annulEntityDocumentEvent: (input) => annulEntityDocumentEvent(regulationDeps, input),
    },
    team: {
      claimIdempotencyKey: (input) =>
        claimIdempotencyKey({ keys: platform.idempotencyKeys }, input),
      listTeam: (input) => listTeam(teamDeps, input),
      inviteMember: (input) => inviteMember(teamDeps, input),
      resendInvitation: (input) => resendInvitation(teamDeps, input),
      revokeInvitation: (input) => revokeInvitation(teamDeps, input),
      changeMemberRole: (input) => changeMemberRole(teamDeps, input),
      setMemberStatus: (input) => setMemberStatus(teamDeps, input),
    },
    sessions: {
      acceptInvitation: (input) => acceptInvitation(platform, input),
      startSession: (input) => startSession(sessionDeps, input),
      resumeSession: (input) => resumeSession(sessionDeps, input),
      endSession: (input) => endSession(sessionDeps, input),
    },
    accessPolicy,
    audits: auditUseCases,
    auditPlan: {
      claimIdempotencyKey: auditUseCases.claimIdempotencyKey,
      suggestAuditPlan: (input) => suggestAuditPlan(auditPlanDeps, input),
      getPlanSuggestions: (input) => getPlanSuggestions(auditPlanDeps, input),
      rejectPlanSuggestion: (input) => rejectPlanSuggestion(auditPlanDeps, input),
      getAuditPlan: (input) => getAuditPlan(auditPlanDeps, input),
      saveAuditPlan: (input) => saveAuditPlan(auditPlanDeps, input),
      getAuditPlanForm: (input) => getAuditPlanForm(auditPlanDeps, input),
      downloadAuditPlan: (input) => downloadAuditPlan(auditPlanDeps, input),
      approveAuditPlan: (input) => approveAuditPlan(auditPlanDeps, input),
      addSignedPlanDocument: (input) => addSignedPlanDocument(auditPlanDeps, input),
      startPlanVersion: (input) => startPlanVersion(auditPlanDeps, input),
      downloadPlanDocument: (input) => downloadPlanDocument(auditPlanDeps, input),
    },
    checklist: {
      claimIdempotencyKey: auditUseCases.claimIdempotencyKey,
      getChecklist: (input) => getChecklist(auditPlanDeps, input),
      addChecklistItem: (input) => addChecklistItem(auditPlanDeps, input),
      changeChecklistItem: (input) => changeChecklistItem(auditPlanDeps, input),
      moveChecklistItem: (input) => moveChecklistItem(auditPlanDeps, input),
      removeChecklistItem: (input) => removeChecklistItem(auditPlanDeps, input),
      getChecklistForm: (input) => getChecklistForm(auditPlanDeps, input),
      downloadChecklist: (input) => downloadChecklist(auditPlanDeps, input),
    },
    annualAuditPlans: {
      claimIdempotencyKey: auditUseCases.claimIdempotencyKey,
      listAnnualAuditPlans: (input) => listAnnualAuditPlans(annualPlanDeps, input),
      registerAnnualAuditPlan: (input) => registerAnnualAuditPlan(annualPlanDeps, input),
      annulAnnualAuditPlan: (input) => annulAnnualAuditPlan(annualPlanDeps, input),
      downloadAnnualAuditPlan: (input) => downloadAnnualAuditPlan(annualPlanDeps, input),
    },
    reminders: {
      scheduleReminder: (input) => scheduleReminder(reminderDeps, input),
      getReminder: (input) => getReminder(reminderDeps, input),
      completeReminder: (input) => completeReminder(reminderDeps, input),
      listReminderNotices: (input) => listReminderNotices(reminderDeps, input),
    },
  } satisfies Pick<
    AppDeps,
    | 'sessions'
    | 'accessPolicy'
    | 'audits'
    | 'auditPlan'
    | 'checklist'
    | 'annualAuditPlans'
    | 'reminders'
    | 'team'
    | 'operator'
    | 'formTemplates'
    | 'regulations'
    | 'documents'
  >;
  return {
    deps,
    auditStore: fakeAudits.store,
    annualPlanStore: annualPlansFake.store,
    audits: fakeAudits.audits,
    advisor: fakeAudits.advisor,
    plantBackupAdvisor: () => (fakeAudits.backupAdvisor = createFakePlanAdvisor()),
    auditForms: fakeAudits.formsFake,
    regulations,
    formTemplates,
  };
}
