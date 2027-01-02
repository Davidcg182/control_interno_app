import {
  addAuditParticipant,
  addChecklistItem,
  annulAnnualAuditPlan,
  assignAuditLead,
  type AuditActivityLog,
  changeChecklistItem,
  downloadChecklist,
  getChecklist,
  getChecklistForm,
  moveChecklistItem,
  removeChecklistItem,
  type AuditForms,
  type AuditRegulations,
  type AuditTeamDirectory,
  type PlanAdvisor,
  getPlanSuggestions,
  rejectPlanSuggestion,
  suggestAuditPlan,
  createAudit,
  addSignedPlanDocument,
  approveAuditPlan,
  downloadAnnualAuditPlan,
  downloadAuditPlan,
  downloadPlanDocument,
  startPlanVersion,
  getAudit,
  getAuditPlan,
  getAuditPlanForm,
  getAuditRegulations,
  listAnnualAuditPlans,
  listAuditParticipants,
  getAuditOverview,
  listAudits,
  listLeadCandidates,
  registerAnnualAuditPlan,
  removeAuditParticipant,
  searchAuditSources,
  changeAuditRegulations,
  saveAuditPlan,
} from '@app/audits/application';
import {
  auditForms,
  createDrizzleAnnualAuditPlanRepository,
  createDrizzleAuditPlanProposals,
  createObjectStorageAnnualAuditPlans,
  createObjectStoragePlanDocuments,
  createDrizzleAuditRepository,
  createDrizzleChecklistRepository,
  createModelPlanAdvisor,
} from '@app/audits/infrastructure';
import { auditsCatalog } from '@app/audits/contracts';
import { operatorCatalog, platformCatalog, productName } from '@app/platform/contracts';
import type { Database } from '@app/database/client';
import {
  acceptInvitation,
  type Actor,
  changeMemberRole,
  claimIdempotencyKey,
  completeReminder,
  createRole,
  disableOperator,
  disableUser,
  endSession,
  ensureOperatorEntity,
  annulFormTemplateVersion,
  describeForm,
  type FormDefinitions,
  getBaseForm,
  type PdfConverter,
  renderForm,
  getEffectiveFormTemplateVersion,
  inspectFormDesign,
  listFormTemplates,
  getReminder,
  inviteHead,
  inviteMember,
  inviteOperator,
  inviteTenant,
  linkExternalIdentity,
  listActiveMembers,
  listEntities,
  listEntityNames,
  listReminderNotices,
  listTeam,
  type IdentityAccounts,
  type Mailer,
  type PendingEntityRequests,
  provisionEntity,
  purgeExpiredSessions,
  purgeIdempotencyKeys,
  recordActivity,
  registerFormTemplateVersion,
  registerUser,
  type ReminderSubjects,
  type ReminderSubjectType,
  resendHeadInvitation,
  resendInvitation,
  resolveActor,
  resumeSession,
  revokeHeadInvitation,
  revokeInvitation,
  type RoleTemplate,
  scheduleReminder,
  sendReminderEmails,
  setEntityStatus,
  setMemberStatus,
  startSession,
} from '@app/platform/application';
import {
  createCaslAccessPolicy,
  createDrizzleActivityLog,
  createDocxDocumentRenderer,
  createDocxFormDesignInspector,
  createDrizzleEmailDeliveryRepository,
  createDrizzleEntityRepository,
  createDrizzleFormTemplateRepository,
  createDrizzleIdempotencyKeyStore,
  createDrizzleReminderRepository,
  createDrizzleRoleRepository,
  createDrizzleSessionStore,
  createDrizzleTeamRepository,
  createDrizzleUserRepository,
  createObjectStorageFormDesignStore,
  createPdfConverter,
  createPostgresEntityDirectory,
  createPostgresIdentityDirectory,
  createPostgresInvitationDirectory,
  createPostgresReminderMailQueue,
  createKeycloakIdentityAccounts,
  createSmtpMailer,
  createZitadelIdentityAccounts,
  type GotenbergOptions,
  type SmtpMailerOptions,
} from '@app/platform/infrastructure';
import {
  addCorpusSource,
  approveCorpusVersion,
  cancelEntityRequests,
  cancelRegulationRequest,
  compareCorpusVersion,
  annulEntityDocumentEvent,
  listEntityDocuments,
  type CorpusRetrievalProfile,
  corpusRetrievalProfile,
  createRegulationRequest,
  describeNoSource,
  dismissCorpusVersion,
  type EmbeddingModel,
  findPassages,
  getCorpusOverview,
  type IngestionJob,
  listAvailableRegulations,
  listPendingRegulationRequests,
  listRegulationRequests,
  listRegulationsInForce,
  reactivateCorpusSource,
  registerEntityDocument,
  type RegulationsActivityLog,
  type RegulationsEntityNames,
  requestIngestion,
  resolveRegulationRequest,
  retireCorpusSource,
  retireEntityDocument,
  runIngestion,
  searchCorpus,
  type SourceFetcher,
  watchCorpusSources,
} from '@app/regulations/application';
import {
  createAvanceJuridicoParser,
  createDrizzleCorpusRepository,
  createDrizzleEntityDocumentRepository,
  createDrizzleRegulationIngestionRepository,
  createDrizzleRegulationRequestRepository,
  createGeminiEmbeddingModel,
  createHttpsSourceFetcher,
  createInProcessLauncher,
  createObjectStorageRawSourceStore,
  createPdfjsDocumentLayoutReader,
  createPdfjsTaggedLayoutReader,
  createPgvectorChunkRetriever,
} from '@app/regulations/infrastructure';
import { regulationsCatalog } from '@app/regulations/contracts';
import { createGeminiEmbedder, type GeminiEmbedderOptions } from '@app/ai/gemini-embedder';
import { createClaudeGenerator } from '@app/ai/claude-generator';
import { createGeminiGenerator } from '@app/ai/gemini-generator';
import type { JsonGenerator, JsonGeneratorOptions } from '@app/ai/json-generator';
import type { ObjectStorage } from '@app/storage/object-storage';
import { err, ok } from '@app/kernel/result';
import type { DraftingModel, loadIdentityAdminConfig } from './config.ts';
import { todayIn } from './today-in.ts';

type InputOf<T> = T extends (deps: never, input: infer I) => unknown ? I : never;

export const moduleCatalogs = [platformCatalog, auditsCatalog, operatorCatalog, regulationsCatalog];

// Hierarchical: each role holds everything the one below it holds.
const assistantCapabilities = ['audits:access', 'audits:audit:read', 'audits:checklist:update'];
const auditorCapabilities = [
  ...assistantCapabilities,
  'audits:audit:update',
  'audits:participant:assign',
];
const headOfControlCapabilities = [
  ...auditorCapabilities,
  'audits:audit:create',
  'audits:audit:read_all',
  'audits:audit:update_all',
  'audits:participant:assign_all',
  'audits:annual_plan:read',
  'audits:annual_plan:register',
  'audits:annual_plan:annul',
  ...platformCatalog.capabilities,
  'regulations:access',
  'regulations:request:create',
  'regulations:request:read',
  'regulations:document:read',
  'regulations:document:register',
  'regulations:document:retire',
  'regulations:document:annul',
];

export const defaultRoles: readonly RoleTemplate[] = [
  { name: 'Jefe de Control', capabilities: headOfControlCapabilities },
  { name: 'Auditor', capabilities: auditorCapabilities },
  { name: 'Auxiliar', capabilities: assistantCapabilities },
];

// Apart from defaultRoles on purpose: no entity but the operators' own ever gets it.
export const operatorRole: RoleTemplate = {
  name: 'Operador',
  capabilities: [
    ...operatorCatalog.capabilities,
    'regulations:access',
    ...regulationsCatalog.operatorOnly,
  ],
};

export interface MailSetup {
  mailer: Mailer;
  // Where the emails send people: PUBLIC_ORIGIN.
  appUrl: string;
}

// For what never emails (seeds, purges, tests of other things): every send fails closed.
export const noMailer: Mailer = { send: () => Promise.resolve(err('mail_unavailable')) };
export const noMail: MailSetup = { mailer: noMailer, appUrl: 'about:blank' };

export const smtpMail = (config: { appUrl: string; smtp: SmtpMailerOptions }): MailSetup => ({
  mailer: createSmtpMailer(config.smtp),
  appUrl: config.appUrl,
});

// For what never touches an account of the provider: every call fails closed.
const accountsUnavailable = () => Promise.resolve(err('identity_unavailable'));
export const noIdentityAccounts: IdentityAccounts = {
  issuer: 'about:blank',
  find: accountsUnavailable,
  create: accountsUnavailable,
  sendActivation: accountsUnavailable,
  setEnabled: accountsUnavailable,
  remove: accountsUnavailable,
};

export const identityAccountsOf = (
  config: ReturnType<typeof loadIdentityAdminConfig>,
): IdentityAccounts =>
  config.provider === 'zitadel'
    ? createZitadelIdentityAccounts({ ...config, applicationName: productName })
    : createKeycloakIdentityAccounts(config);

const mailContextOf = (setup: MailSetup) => ({
  ...setup,
  productName,
  timeZone: entityTimeZone,
});

export function composePlatform(
  db: Database,
  mailSetup: MailSetup,
  accounts: IdentityAccounts = noIdentityAccounts,
) {
  const entities = createDrizzleEntityRepository(db);
  const roles = createDrizzleRoleRepository(db);
  const users = createDrizzleUserRepository(db);
  const identities = createPostgresIdentityDirectory(db);
  const sessions = createDrizzleSessionStore(db);
  const activityLog = createDrizzleActivityLog(db);
  const keys = createDrizzleIdempotencyKeyStore(db);
  const team = createDrizzleTeamRepository(db);
  const invitations = createPostgresInvitationDirectory(db);
  const emailDeliveries = createDrizzleEmailDeliveryRepository(db);
  const mail = mailContextOf(mailSetup);
  const catalogs = moduleCatalogs;
  const now = () => new Date();
  const accessPolicy = createCaslAccessPolicy();
  const sessionDeps = { identities, users, roles, catalogs, sessions, activityLog, now };
  const mailDeps = { users, accounts, entities, emailDeliveries, mail };
  const teamDeps = {
    ...mailDeps,
    team,
    roles,
    catalogs,
    invitations,
    activityLog,
    now,
    policy: accessPolicy,
  };
  const operatorDeps = { ...teamDeps, defaultRoles };
  const entityDirectory = createPostgresEntityDirectory(db);

  return {
    entityExists: (entityId: string) => entities.exists(entityId),
    provisionEntity: (input: InputOf<typeof provisionEntity>) =>
      provisionEntity({ entities, catalogs, defaultRoles }, input),
    createRole: (input: InputOf<typeof createRole>) => createRole({ roles, catalogs }, input),
    roleIdByName: (input: { entityId: string; name: string }) =>
      roles.findIdByName(input.entityId, input.name),
    registerUser: (input: InputOf<typeof registerUser>) => registerUser({ users, roles }, input),
    linkExternalIdentity: (input: InputOf<typeof linkExternalIdentity>) =>
      linkExternalIdentity({ users }, input),
    disableUser: (input: InputOf<typeof disableUser>) => disableUser({ users }, input),
    resolveActor: (input: InputOf<typeof resolveActor>) =>
      resolveActor({ identities, users, roles, catalogs }, input),
    startSession: (input: InputOf<typeof startSession>) => startSession(sessionDeps, input),
    resumeSession: (input: InputOf<typeof resumeSession>) => resumeSession(sessionDeps, input),
    endSession: (input: InputOf<typeof endSession>) => endSession({ sessions, activityLog }, input),
    recordActivity: (input: InputOf<typeof recordActivity>) =>
      recordActivity({ activityLog }, input),
    purgeExpiredSessions: () => purgeExpiredSessions({ sessions }),
    claimIdempotencyKey: (input: InputOf<typeof claimIdempotencyKey>) =>
      claimIdempotencyKey({ keys }, input),
    purgeIdempotencyKeys: () => purgeIdempotencyKeys({ keys }),
    acceptInvitation: (input: InputOf<typeof acceptInvitation>) =>
      acceptInvitation({ invitations, team, activityLog }, input),
    listTeam: (input: InputOf<typeof listTeam>) => listTeam(teamDeps, input),
    inviteMember: (input: InputOf<typeof inviteMember>) => inviteMember(teamDeps, input),
    revokeInvitation: (input: InputOf<typeof revokeInvitation>) =>
      revokeInvitation(teamDeps, input),
    changeMemberRole: (input: InputOf<typeof changeMemberRole>) =>
      changeMemberRole(teamDeps, input),
    setMemberStatus: (input: InputOf<typeof setMemberStatus>) => setMemberStatus(teamDeps, input),
    listActiveMembers: (input: InputOf<typeof listActiveMembers>) =>
      listActiveMembers(teamDeps, input),
    inviteTenant: (input: InputOf<typeof inviteTenant>) => inviteTenant(operatorDeps, input),
    inviteHead: (input: InputOf<typeof inviteHead>) => inviteHead(teamDeps, input),
    resendInvitation: (input: InputOf<typeof resendInvitation>) =>
      resendInvitation(teamDeps, input),
    resendHeadInvitation: (input: InputOf<typeof resendHeadInvitation>) =>
      resendHeadInvitation(teamDeps, input),
    revokeHeadInvitation: (input: InputOf<typeof revokeHeadInvitation>) =>
      revokeHeadInvitation(teamDeps, input),
    listEntities: (input: InputOf<typeof listEntities>) =>
      listEntities({ entityDirectory, policy: accessPolicy, now }, input),
    entityNames: (input: InputOf<typeof listEntityNames>) => listEntityNames({ entities }, input),
    ensureOperatorEntity: () => ensureOperatorEntity({ entities, catalogs, operatorRole }),
    inviteOperator: (input: InputOf<typeof inviteOperator>) =>
      inviteOperator({ ...teamDeps, operatorRole }, input),
    disableOperator: (input: InputOf<typeof disableOperator>) => disableOperator(teamDeps, input),
    accessPolicy,
  };
}

type Platform = ReturnType<typeof composePlatform>;

// Every form the app fills, by the module that owns its data: today, the ones of audits.
const formDefinitions: FormDefinitions = {
  list: () => auditForms,
  baseDesign: async (code) => {
    const form = auditForms.find((f) => f.code === code);
    if (!form) throw new Error(`No base design for ${code}`);
    return form.readBaseDesign();
  },
};

export const pdfConverterOf = (config: GotenbergOptions): PdfConverter =>
  createPdfConverter(config);

// Apart from composePlatform so the seeds and the jobs need no object storage configuration.
export function composeFormTemplates(
  db: Database,
  platform: Platform,
  objectStorage: ObjectStorage,
  pdf: PdfConverter,
) {
  const deps = {
    templates: createDrizzleFormTemplateRepository(db),
    designs: createObjectStorageFormDesignStore(objectStorage),
    inspector: createDocxFormDesignInspector(),
    definitions: formDefinitions,
    renderer: createDocxDocumentRenderer(),
    pdf,
    activityLog: createDrizzleActivityLog(db),
    policy: platform.accessPolicy,
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    listFormTemplates: (input: InputOf<typeof listFormTemplates>) => listFormTemplates(deps, input),
    inspectFormDesign: (input: InputOf<typeof inspectFormDesign>) => inspectFormDesign(deps, input),
    registerFormTemplateVersion: (input: InputOf<typeof registerFormTemplateVersion>) =>
      registerFormTemplateVersion(deps, input),
    annulFormTemplateVersion: (input: InputOf<typeof annulFormTemplateVersion>) =>
      annulFormTemplateVersion(deps, input),
    getEffectiveFormTemplateVersion: (input: InputOf<typeof getEffectiveFormTemplateVersion>) =>
      getEffectiveFormTemplateVersion(deps, input),
    getBaseForm: (input: InputOf<typeof getBaseForm>) => getBaseForm(deps, input),
    describeForm: (input: InputOf<typeof describeForm>) => describeForm(deps, input),
    renderForm: (input: InputOf<typeof renderForm>) => renderForm(deps, input),
  };
}

type FormTemplates = ReturnType<typeof composeFormTemplates>;

// audits never imports platform: its consumer ports are wired here to the platform facade.
export const auditActivityLogOf = (
  platform: Pick<Platform, 'recordActivity'>,
): AuditActivityLog => ({
  record: (entry) => platform.recordActivity(entry),
});

export const auditTeamDirectoryOf = (
  platform: Pick<Platform, 'listActiveMembers'>,
): AuditTeamDirectory => ({
  listActive: async (entityId) =>
    (await platform.listActiveMembers({ entityId })).map((member) => ({
      userId: member.userId,
      displayName: member.displayName,
      canEdit: member.capabilities.includes('audits:audit:update'),
    })),
});

const auditFormFailures = {
  renderer_busy: 'busy',
  render_failed: 'failed',
  pdf_unavailable: 'pdf_unavailable',
} as const;

// audits only asks for the forms it declared above, so an unknown one is a wiring mistake.
export const auditFormsOf = (
  forms: Pick<FormTemplates, 'describeForm' | 'renderForm'>,
): AuditForms => ({
  describe: async (request) => {
    const described = await forms.describeForm(request);
    if (!described.ok) throw new Error(`No definition of the form ${request.code}`);
    return described.value;
  },
  render: async (request) => {
    const rendered = await forms.renderForm(request);
    if (rendered.ok) return rendered;
    if (rendered.error === 'unknown_form') {
      throw new Error(`No definition of the form ${request.code}`);
    }
    return err(auditFormFailures[rendered.error]);
  },
});

// Apart from composeAudits so the reminders job needs neither object storage nor Gotenberg.
export function composeAuditPlan(
  db: Database,
  platform: Platform,
  regulations: AuditRegulations,
  forms: AuditForms,
  objectStorage: ObjectStorage,
  advisor: PlanAdvisor,
  backupAdvisor?: PlanAdvisor,
) {
  const today = todayIn(entityTimeZone);
  const deps = {
    audits: createDrizzleAuditRepository(db),
    proposals: createDrizzleAuditPlanProposals(db),
    advisor,
    backupAdvisor,
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
    regulations,
    team: auditTeamDirectoryOf(platform),
    forms,
    planDocuments: createObjectStoragePlanDocuments(objectStorage),
    today,
    // Colombia has no daylight saving time.
    dayStart: () => new Date(`${today()}T00:00:00-05:00`),
    dayOf: (instant: Date) => todayIn(entityTimeZone, () => instant)(),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    suggestAuditPlan: (input: InputOf<typeof suggestAuditPlan>) => suggestAuditPlan(deps, input),
    getPlanSuggestions: (input: InputOf<typeof getPlanSuggestions>) =>
      getPlanSuggestions(deps, input),
    rejectPlanSuggestion: (input: InputOf<typeof rejectPlanSuggestion>) =>
      rejectPlanSuggestion(deps, input),
    getAuditPlan: (input: InputOf<typeof getAuditPlan>) => getAuditPlan(deps, input),
    saveAuditPlan: (input: InputOf<typeof saveAuditPlan>) => saveAuditPlan(deps, input),
    getAuditPlanForm: (input: InputOf<typeof getAuditPlanForm>) => getAuditPlanForm(deps, input),
    downloadAuditPlan: (input: InputOf<typeof downloadAuditPlan>) => downloadAuditPlan(deps, input),
    approveAuditPlan: (input: InputOf<typeof approveAuditPlan>) => approveAuditPlan(deps, input),
    addSignedPlanDocument: (input: InputOf<typeof addSignedPlanDocument>) =>
      addSignedPlanDocument(deps, input),
    startPlanVersion: (input: InputOf<typeof startPlanVersion>) => startPlanVersion(deps, input),
    downloadPlanDocument: (input: InputOf<typeof downloadPlanDocument>) =>
      downloadPlanDocument(deps, input),
  };
}

// Apart from composeAudits, like the plan: it fills a form.
export function composeChecklist(
  db: Database,
  platform: Platform,
  regulations: AuditRegulations,
  forms: AuditForms,
) {
  const deps = {
    audits: createDrizzleAuditRepository(db),
    checklists: createDrizzleChecklistRepository(db),
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
    regulations,
    team: auditTeamDirectoryOf(platform),
    forms,
    today: todayIn(entityTimeZone),
    dayOf: (instant: Date) => todayIn(entityTimeZone, () => instant)(),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    getChecklist: (input: InputOf<typeof getChecklist>) => getChecklist(deps, input),
    addChecklistItem: (input: InputOf<typeof addChecklistItem>) => addChecklistItem(deps, input),
    changeChecklistItem: (input: InputOf<typeof changeChecklistItem>) =>
      changeChecklistItem(deps, input),
    moveChecklistItem: (input: InputOf<typeof moveChecklistItem>) => moveChecklistItem(deps, input),
    removeChecklistItem: (input: InputOf<typeof removeChecklistItem>) =>
      removeChecklistItem(deps, input),
    getChecklistForm: (input: InputOf<typeof getChecklistForm>) => getChecklistForm(deps, input),
    downloadChecklist: (input: InputOf<typeof downloadChecklist>) => downloadChecklist(deps, input),
  };
}

// Apart from composeAudits, so the reminders job needs no storage.
export function composeAnnualAuditPlans(
  db: Database,
  platform: Platform,
  objectStorage: ObjectStorage,
) {
  const deps = {
    annualPlans: createDrizzleAnnualAuditPlanRepository(db),
    annualPlanFiles: createObjectStorageAnnualAuditPlans(objectStorage),
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
    team: auditTeamDirectoryOf(platform),
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    listAnnualAuditPlans: (input: InputOf<typeof listAnnualAuditPlans>) =>
      listAnnualAuditPlans(deps, input),
    registerAnnualAuditPlan: (input: InputOf<typeof registerAnnualAuditPlan>) =>
      registerAnnualAuditPlan(deps, input),
    annulAnnualAuditPlan: (input: InputOf<typeof annulAnnualAuditPlan>) =>
      annulAnnualAuditPlan(deps, input),
    downloadAnnualAuditPlan: (input: InputOf<typeof downloadAnnualAuditPlan>) =>
      downloadAnnualAuditPlan(deps, input),
  };
}

export function composeAudits(db: Database, platform: Platform, regulations: AuditRegulations) {
  const deps = {
    audits: createDrizzleAuditRepository(db),
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
    regulations,
    team: auditTeamDirectoryOf(platform),
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    createAudit: (input: InputOf<typeof createAudit>) => createAudit(deps, input),
    getAudit: (input: InputOf<typeof getAudit>) => getAudit(deps, input),
    listAudits: (input: InputOf<typeof listAudits>) => listAudits(deps, input),
    getAuditOverview: (input: InputOf<typeof getAuditOverview>) => getAuditOverview(deps, input),
    assignAuditLead: (input: InputOf<typeof assignAuditLead>) => assignAuditLead(deps, input),
    listLeadCandidates: (input: InputOf<typeof listLeadCandidates>) =>
      listLeadCandidates(deps, input),
    listAuditParticipants: (input: InputOf<typeof listAuditParticipants>) =>
      listAuditParticipants(deps, input),
    addAuditParticipant: (input: InputOf<typeof addAuditParticipant>) =>
      addAuditParticipant(deps, input),
    removeAuditParticipant: (input: InputOf<typeof removeAuditParticipant>) =>
      removeAuditParticipant(deps, input),
    getAuditRegulations: (input: InputOf<typeof getAuditRegulations>) =>
      getAuditRegulations(deps, input),
    changeAuditRegulations: (input: InputOf<typeof changeAuditRegulations>) =>
      changeAuditRegulations(deps, input),
    searchAuditSources: (input: InputOf<typeof searchAuditSources>) =>
      searchAuditSources(deps, input),
  };
}

type Audits = ReturnType<typeof composeAudits>;

type SubjectResolver = (actor: Actor, subjectId: string) => Promise<{ label: string } | null>;

// platform never imports a module that owns reminder subjects: each type is wired here, and a new
// type does not compile until it is. Any error of the module resolves nothing (fails closed).
export const reminderSubjectsOf = (audits: Pick<Audits, 'getAudit'>): ReminderSubjects => {
  const resolvers: Record<ReminderSubjectType, SubjectResolver> = {
    audit: async (actor, auditId) => {
      const found = await audits.getAudit({ actor, auditId });
      return found.ok ? { label: found.value.title } : null;
    },
  };
  return { resolve: (actor, subject) => resolvers[subject.type](actor, subject.id) };
};

// The entities are Colombian public bodies: a due date is a day in Colombia.
export const entityTimeZone = 'America/Bogota';

export function composeReminders(
  db: Database,
  audits: Pick<Audits, 'getAudit'>,
  mailSetup: MailSetup,
  today: () => string = todayIn(entityTimeZone),
) {
  const deps = {
    reminders: createDrizzleReminderRepository(db),
    subjects: reminderSubjectsOf(audits),
    today,
  };
  const emailDeps = {
    ...deps,
    reminderMailQueue: createPostgresReminderMailQueue(db),
    users: createDrizzleUserRepository(db),
    roles: createDrizzleRoleRepository(db),
    catalogs: moduleCatalogs,
    emailDeliveries: createDrizzleEmailDeliveryRepository(db),
    mail: mailContextOf(mailSetup),
  };
  return {
    scheduleReminder: (input: InputOf<typeof scheduleReminder>) => scheduleReminder(deps, input),
    getReminder: (input: InputOf<typeof getReminder>) => getReminder(deps, input),
    completeReminder: (input: InputOf<typeof completeReminder>) => completeReminder(deps, input),
    listReminderNotices: (input: InputOf<typeof listReminderNotices>) =>
      listReminderNotices(deps, input),
    sendReminderEmails: () => sendReminderEmails(emailDeps),
  };
}

// Reading the corpus and the entity documents needs only the database and the embedding model:
// the API server composes this part alone. The profile is replaceable only for calibration.
export function composeRegulationSearch(
  db: Database,
  embedder: EmbeddingModel,
  profile: CorpusRetrievalProfile = corpusRetrievalProfile,
) {
  const corpus = createDrizzleCorpusRepository(db);
  const documents = createDrizzleEntityDocumentRepository(db);
  const searchDeps = {
    corpus,
    documents,
    retriever: createPgvectorChunkRetriever(db),
    embedder,
    profile,
  };
  return {
    profile,
    listAvailableRegulations: (input: InputOf<typeof listAvailableRegulations>) =>
      listAvailableRegulations({ corpus }, input),
    searchCorpus: (input: InputOf<typeof searchCorpus>) => searchCorpus(searchDeps, input),
    findPassages: (input: InputOf<typeof findPassages>) => findPassages(searchDeps, input),
  };
}

const corpusAdapters = (
  db: Database,
  objectStorage: ObjectStorage,
  embedder: EmbeddingModel,
  fetcher: SourceFetcher,
) => ({
  corpus: createDrizzleCorpusRepository(db),
  rawSources: createObjectStorageRawSourceStore(objectStorage),
  parser: createAvanceJuridicoParser(),
  embedder,
  fetcher,
  now: () => new Date(),
});

// What runs from a terminal, without an actor: watching the sources, the diagnostic search and
// the documents the operator registers for one entity.
export function composeRegulations(
  db: Database,
  objectStorage: ObjectStorage,
  embedder: EmbeddingModel,
  fetcher: SourceFetcher,
  profile: CorpusRetrievalProfile = corpusRetrievalProfile,
) {
  const adapters = corpusAdapters(db, objectStorage, embedder, fetcher);
  return {
    ...composeRegulationSearch(db, embedder, profile),
    watchCorpusSources: () => watchCorpusSources(adapters),
  };
}

// regulations never imports platform: its consumer port is wired here to the platform facade.
export const regulationsActivityLogOf = (
  platform: Pick<Platform, 'recordActivity'>,
): RegulationsActivityLog => ({
  record: (entry) => platform.recordActivity(entry),
});

export const regulationsEntityNamesOf = (
  platform: Pick<Platform, 'entityNames'>,
): RegulationsEntityNames => ({
  namesOf: (entityIds) => platform.entityNames({ entityIds }),
});

// What a head of control sees and asks, and what the operator answers: needs only the database.
export function composeRegulationRequests(db: Database, platform: Platform) {
  const deps = {
    corpus: createDrizzleCorpusRepository(db),
    requests: createDrizzleRegulationRequestRepository(db),
    entityNames: regulationsEntityNamesOf(platform),
    activityLog: regulationsActivityLogOf(platform),
    policy: platform.accessPolicy,
    now: () => new Date(),
    today: todayIn(entityTimeZone),
  };
  return {
    listRegulationsInForce: (input: InputOf<typeof listRegulationsInForce>) =>
      listRegulationsInForce(deps, input),
    createRegulationRequest: (input: InputOf<typeof createRegulationRequest>) =>
      createRegulationRequest(deps, input),
    cancelRegulationRequest: (input: InputOf<typeof cancelRegulationRequest>) =>
      cancelRegulationRequest(deps, input),
    listRegulationRequests: (input: InputOf<typeof listRegulationRequests>) =>
      listRegulationRequests(deps, input),
    listPendingRegulationRequests: (input: InputOf<typeof listPendingRegulationRequests>) =>
      listPendingRegulationRequests(deps, input),
    resolveRegulationRequest: (input: InputOf<typeof resolveRegulationRequest>) =>
      resolveRegulationRequest(deps, input),
    cancelEntityRequests: (input: InputOf<typeof cancelEntityRequests>) =>
      cancelEntityRequests(deps, input),
  };
}

type RegulationRequests = ReturnType<typeof composeRegulationRequests>;

// platform never imports regulations: its consumer port is wired here to the regulations facade.
// An operator without the capability to answer requests is a badly granted role: it throws.
export const pendingEntityRequestsOf = (
  regulations: Pick<RegulationRequests, 'cancelEntityRequests'>,
): PendingEntityRequests => ({
  cancelAll: async (input) => {
    const cancelled = await regulations.cancelEntityRequests(input);
    if (!cancelled.ok) throw new Error(`cancelEntityRequests failed: ${cancelled.error}`);
  },
});

// Apart from composePlatform: it needs regulations, which is composed over platform.
export function composeEntityAdministration(
  db: Database,
  platform: Pick<Platform, 'accessPolicy'>,
  requests: PendingEntityRequests,
  accounts: IdentityAccounts,
) {
  const deps = {
    entities: createDrizzleEntityRepository(db),
    sessions: createDrizzleSessionStore(db),
    team: createDrizzleTeamRepository(db),
    users: createDrizzleUserRepository(db),
    activityLog: createDrizzleActivityLog(db),
    policy: platform.accessPolicy,
    requests,
    accounts,
  };
  return {
    setEntityStatus: (input: InputOf<typeof setEntityStatus>) => setEntityStatus(deps, input),
  };
}

// The documents of an entity, as its heads of control keep them from the screen.
export function composeEntityDocuments(
  db: Database,
  platform: Platform,
  outbound: { objectStorage: ObjectStorage; embedder: EmbeddingModel },
) {
  const deps = {
    documents: createDrizzleEntityDocumentRepository(db),
    reader: createPdfjsDocumentLayoutReader(),
    rawSources: createObjectStorageRawSourceStore(outbound.objectStorage),
    embedder: outbound.embedder,
    activityLog: regulationsActivityLogOf(platform),
    policy: platform.accessPolicy,
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    listEntityDocuments: (input: InputOf<typeof listEntityDocuments>) =>
      listEntityDocuments(deps, input),
    registerEntityDocument: (input: InputOf<typeof registerEntityDocument>) =>
      registerEntityDocument(deps, input),
    retireEntityDocument: (input: InputOf<typeof retireEntityDocument>) =>
      retireEntityDocument(deps, input),
    annulEntityDocumentEvent: (input: InputOf<typeof annulEntityDocumentEvent>) =>
      annulEntityDocumentEvent(deps, input),
  };
}

// The national corpus as the operator administers it from the screen.
export function composeCorpusAdministration(
  db: Database,
  platform: Platform,
  outbound: { objectStorage: ObjectStorage; embedder: EmbeddingModel; fetcher: SourceFetcher },
  onIngestionError: (error: unknown, job: IngestionJob) => void,
) {
  const adapters = corpusAdapters(db, outbound.objectStorage, outbound.embedder, outbound.fetcher);
  const ingestions = createDrizzleRegulationIngestionRepository(db);
  const runDeps = { ...adapters, ingestions, reader: createPdfjsTaggedLayoutReader() };
  const launcher = createInProcessLauncher({
    run: (job) => runIngestion(runDeps, job),
    interrupt: ({ entityId, ingestionId }) =>
      ingestions.finish(entityId, ingestionId, {
        status: 'failed',
        failure: 'interrupted',
        finishedAt: adapters.now().toISOString(),
      }),
    onError: onIngestionError,
  });
  const deps = {
    ...adapters,
    ingestions,
    launcher,
    activityLog: regulationsActivityLogOf(platform),
    policy: platform.accessPolicy,
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    getCorpusOverview: (input: InputOf<typeof getCorpusOverview>) => getCorpusOverview(deps, input),
    compareCorpusVersion: (input: InputOf<typeof compareCorpusVersion>) =>
      compareCorpusVersion(deps, input),
    addCorpusSource: (input: InputOf<typeof addCorpusSource>) => addCorpusSource(deps, input),
    requestIngestion: (input: InputOf<typeof requestIngestion>) => requestIngestion(deps, input),
    approveCorpusVersion: (input: InputOf<typeof approveCorpusVersion>) =>
      approveCorpusVersion(deps, input),
    dismissCorpusVersion: (input: InputOf<typeof dismissCorpusVersion>) =>
      dismissCorpusVersion(deps, input),
    retireCorpusSource: (input: InputOf<typeof retireCorpusSource>) =>
      retireCorpusSource(deps, input),
    reactivateCorpusSource: (input: InputOf<typeof reactivateCorpusSource>) =>
      reactivateCorpusSource(deps, input),
    interruptIngestions: () => launcher.close(),
  };
}

type RegulationSearch = ReturnType<typeof composeRegulationSearch>;

// The API server exposes no search until phase 1 and holds no embedding key: a search through it
// answers unavailable (fails closed) instead of reaching a model.
export const noEmbeddingModel: EmbeddingModel = {
  model: 'none',
  dimensions: 768,
  embedDocuments: () => Promise.resolve(err('embedding_unavailable')),
  embedQuery: () => Promise.resolve(err('embedding_unavailable')),
};

// audits never imports regulations: its consumer port is wired here to the regulations facade,
// with plain DTO. An input the audit use cases never send (a bad date or code) is a bug: it throws.
export const auditRegulationsOf = (
  regulations: Pick<RegulationSearch, 'listAvailableRegulations' | 'searchCorpus' | 'findPassages'>,
): AuditRegulations => ({
  listAvailable: async ({ asOf }) => {
    const listed = await regulations.listAvailableRegulations({ asOf });
    if (!listed.ok) throw new Error(`listAvailableRegulations failed: ${listed.error}`);
    return listed.value.map(({ code, title, versionId }) => ({ code, title, versionId }));
  },
  search: async ({ entityId, query, asOf, codes }) => {
    const found = await regulations.searchCorpus({
      query,
      asOf,
      documentCodes: codes,
      scope: { entityId },
    });
    if (!found.ok) {
      if (found.error === 'embedding_unavailable' || found.error === 'embedding_quota_exhausted') {
        return err('unavailable');
      }
      throw new Error(`searchCorpus failed: ${found.error}`);
    }
    const answer = found.value;
    if (answer.outcome === 'no_source') {
      return ok({
        outcome: 'no_source',
        reason: answer.reason.code,
        explanation: describeNoSource(answer.reason),
      });
    }
    return ok({
      outcome: 'source',
      sources: answer.results.map((hit) => ({
        documentCode: hit.citation.documentCode,
        documentTitle: hit.citation.documentTitle,
        citation: hit.citation.text,
        quote: hit.citation.quote,
        similarity: hit.similarity,
      })),
    });
  },
  findPassages: async ({ query, asOf, codes, perNorm }) => {
    const found = await regulations.findPassages({ query, asOf, codes, perDocument: perNorm });
    if (found.ok) return found;
    return err(found.error === 'embedding_quota_exhausted' ? 'quota_exhausted' : 'unavailable');
  },
});

export const corpusToday = todayIn(entityTimeZone);

export const composeCorpusOutbound = (config: {
  gemini: GeminiEmbedderOptions;
  sourceHosts: readonly string[];
}) => ({
  embedder: createGeminiEmbeddingModel(createGeminiEmbedder(config.gemini)),
  fetcher: createHttpsSourceFetcher({ allowedHosts: config.sourceHosts }),
});

// Why these two: docs/diseno/012-S0-04-hallazgo-estructurado.md.
const draftingGenerators: Record<DraftingModel, (options: JsonGeneratorOptions) => JsonGenerator> =
  {
    'gemini-4-hydrogen': createGeminiGenerator,
    'claude-sonnet-5-6': createClaudeGenerator,
  };

export const planAdvisorOf = (
  config: { model: DraftingModel; apiKey: string; timeoutMs: number },
  onFailure: (error: unknown) => void,
): PlanAdvisor => createModelPlanAdvisor(draftingGenerators[config.model](config), onFailure);

// For searches somebody waits for: the retries of an ingestion would outlast the request.
export const interactiveEmbeddingModel = (apiKey: string, onFailure: (error: unknown) => void) =>
  createGeminiEmbeddingModel(
    createGeminiEmbedder({ apiKey, timeoutMs: 10_000, maxRetries: 0 }),
    onFailure,
  );
