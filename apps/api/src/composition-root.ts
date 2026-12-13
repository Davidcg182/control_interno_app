import {
  type AuditActivityLog,
  type AuditRegulations,
  createAudit,
  getAudit,
  getAuditRegulations,
  listAudits,
  searchAuditSources,
  setAuditRegulations,
} from '@app/audits/application';
import { createDrizzleAuditRepository } from '@app/audits/infrastructure';
import { auditsCatalog } from '@app/audits/contracts';
import type { Database } from '@app/database/client';
import {
  type Actor,
  claimIdempotencyKey,
  completeReminder,
  createRole,
  disableUser,
  endSession,
  getEffectiveFormTemplateVersion,
  getReminder,
  linkExternalIdentity,
  listReminderNotices,
  provisionEntity,
  purgeExpiredSessions,
  purgeIdempotencyKeys,
  recordActivity,
  registerFormTemplateVersion,
  registerUser,
  type ReminderSubjects,
  type ReminderSubjectType,
  resolveActor,
  resumeSession,
  type RoleTemplate,
  scheduleReminder,
  startSession,
} from '@app/platform/application';
import {
  createCaslAccessPolicy,
  createDrizzleActivityLog,
  createDocxFormDesignInspector,
  createDrizzleEntityRepository,
  createDrizzleFormTemplateRepository,
  createDrizzleIdempotencyKeyStore,
  createDrizzleReminderRepository,
  createDrizzleRoleRepository,
  createDrizzleSessionStore,
  createDrizzleUserRepository,
  createObjectStorageFormDesignStore,
  createPostgresIdentityDirectory,
} from '@app/platform/infrastructure';
import {
  addCorpusSource,
  approveCorpusVersion,
  type CorpusRetrievalProfile,
  corpusRetrievalProfile,
  describeNoSource,
  type EmbeddingModel,
  ingestCorpusSource,
  listAvailableRegulations,
  listCorpusCandidates,
  registerEntityDocument,
  retireCorpusSource,
  retireEntityDocument,
  searchCorpus,
  type SourceFetcher,
  watchCorpusSources,
} from '@app/regulations/application';
import {
  createAvanceJuridicoParser,
  createDrizzleCorpusRepository,
  createDrizzleEntityDocumentRepository,
  createGeminiEmbeddingModel,
  createHttpsSourceFetcher,
  createObjectStorageRawSourceStore,
  createPdfjsDocumentLayoutReader,
  createPgvectorChunkRetriever,
} from '@app/regulations/infrastructure';
import { createGeminiEmbedder, type GeminiEmbedderOptions } from '@app/ai/gemini-embedder';
import type { ObjectStorage } from '@app/storage/object-storage';
import { err, ok } from '@app/kernel/result';
import { todayIn } from './today-in.ts';

type InputOf<T> = T extends (deps: never, input: infer I) => unknown ? I : never;

export const moduleCatalogs = [auditsCatalog];

export const defaultRoles: readonly RoleTemplate[] = [
  { name: 'Auditor', capabilities: auditsCatalog.capabilities },
];

export function composePlatform(db: Database) {
  const entities = createDrizzleEntityRepository(db);
  const roles = createDrizzleRoleRepository(db);
  const users = createDrizzleUserRepository(db);
  const identities = createPostgresIdentityDirectory(db);
  const sessions = createDrizzleSessionStore(db);
  const activityLog = createDrizzleActivityLog(db);
  const keys = createDrizzleIdempotencyKeyStore(db);
  const catalogs = moduleCatalogs;
  const sessionDeps = { identities, roles, catalogs, sessions, activityLog, now: () => new Date() };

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
      resolveActor({ identities, roles, catalogs }, input),
    startSession: (input: InputOf<typeof startSession>) => startSession(sessionDeps, input),
    resumeSession: (input: InputOf<typeof resumeSession>) => resumeSession(sessionDeps, input),
    endSession: (input: InputOf<typeof endSession>) => endSession({ sessions, activityLog }, input),
    recordActivity: (input: InputOf<typeof recordActivity>) =>
      recordActivity({ activityLog }, input),
    purgeExpiredSessions: () => purgeExpiredSessions({ sessions }),
    claimIdempotencyKey: (input: InputOf<typeof claimIdempotencyKey>) =>
      claimIdempotencyKey({ keys }, input),
    purgeIdempotencyKeys: () => purgeIdempotencyKeys({ keys }),
    accessPolicy: createCaslAccessPolicy(),
  };
}

// Apart from composePlatform so the server and the seeds need no object storage configuration
// until something they run stores objects.
export function composeFormTemplates(db: Database, objectStorage: ObjectStorage) {
  const deps = {
    templates: createDrizzleFormTemplateRepository(db),
    designs: createObjectStorageFormDesignStore(objectStorage),
    inspector: createDocxFormDesignInspector(),
  };
  return {
    registerFormTemplateVersion: (input: InputOf<typeof registerFormTemplateVersion>) =>
      registerFormTemplateVersion(deps, input),
    getEffectiveFormTemplateVersion: (input: InputOf<typeof getEffectiveFormTemplateVersion>) =>
      getEffectiveFormTemplateVersion(deps, input),
  };
}

type Platform = ReturnType<typeof composePlatform>;

// audits never imports platform: its consumer ports are wired here to the platform facade.
export const auditActivityLogOf = (
  platform: Pick<Platform, 'recordActivity'>,
): AuditActivityLog => ({
  record: (entry) => platform.recordActivity(entry),
});

export function composeAudits(db: Database, platform: Platform, regulations: AuditRegulations) {
  const deps = {
    audits: createDrizzleAuditRepository(db),
    activityLog: auditActivityLogOf(platform),
    policy: platform.accessPolicy,
    regulations,
    today: todayIn(entityTimeZone),
  };
  return {
    claimIdempotencyKey: platform.claimIdempotencyKey,
    createAudit: (input: InputOf<typeof createAudit>) => createAudit(deps, input),
    getAudit: (input: InputOf<typeof getAudit>) => getAudit(deps, input),
    listAudits: (input: InputOf<typeof listAudits>) => listAudits(deps, input),
    getAuditRegulations: (input: InputOf<typeof getAuditRegulations>) =>
      getAuditRegulations(deps, input),
    setAuditRegulations: (input: InputOf<typeof setAuditRegulations>) =>
      setAuditRegulations(deps, input),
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

export function composeReminders(db: Database, audits: Pick<Audits, 'getAudit'>) {
  const deps = {
    reminders: createDrizzleReminderRepository(db),
    subjects: reminderSubjectsOf(audits),
    today: todayIn(entityTimeZone),
  };
  return {
    scheduleReminder: (input: InputOf<typeof scheduleReminder>) => scheduleReminder(deps, input),
    getReminder: (input: InputOf<typeof getReminder>) => getReminder(deps, input),
    completeReminder: (input: InputOf<typeof completeReminder>) => completeReminder(deps, input),
    listReminderNotices: (input: InputOf<typeof listReminderNotices>) =>
      listReminderNotices(deps, input),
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
  };
}

// The national corpus has no entity: its use cases take no actor until F0-12 brings the
// operator's capabilities. Entity documents are registered by the operator for one entity.
export function composeRegulations(
  db: Database,
  objectStorage: ObjectStorage,
  embedder: EmbeddingModel,
  fetcher: SourceFetcher,
  profile: CorpusRetrievalProfile = corpusRetrievalProfile,
) {
  const corpus = createDrizzleCorpusRepository(db);
  const documents = createDrizzleEntityDocumentRepository(db);
  const rawSources = createObjectStorageRawSourceStore(objectStorage);
  const ingestDeps = {
    corpus,
    fetcher,
    parser: createAvanceJuridicoParser(),
    rawSources,
    embedder,
    now: () => new Date(),
  };
  const registerDeps = {
    documents,
    reader: createPdfjsDocumentLayoutReader(),
    rawSources,
    embedder,
  };
  return {
    ...composeRegulationSearch(db, embedder, profile),
    addCorpusSource: (input: InputOf<typeof addCorpusSource>) =>
      addCorpusSource({ corpus, fetcher }, input),
    ingestCorpusSource: (input: InputOf<typeof ingestCorpusSource>) =>
      ingestCorpusSource(ingestDeps, input),
    watchCorpusSources: () => watchCorpusSources(ingestDeps),
    listCorpusCandidates: () => listCorpusCandidates({ corpus }),
    approveCorpusVersion: (input: InputOf<typeof approveCorpusVersion>) =>
      approveCorpusVersion({ corpus }, input),
    retireCorpusSource: (input: InputOf<typeof retireCorpusSource>) =>
      retireCorpusSource({ corpus }, input),
    registerEntityDocument: (input: InputOf<typeof registerEntityDocument>) =>
      registerEntityDocument(registerDeps, input),
    retireEntityDocument: (input: InputOf<typeof retireEntityDocument>) =>
      retireEntityDocument({ documents }, input),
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
  regulations: Pick<RegulationSearch, 'listAvailableRegulations' | 'searchCorpus'>,
): AuditRegulations => ({
  listAvailable: async ({ asOf }) => {
    const listed = await regulations.listAvailableRegulations({ asOf });
    if (!listed.ok) throw new Error(`listAvailableRegulations failed: ${listed.error}`);
    return listed.value.map(({ code, title }) => ({ code, title }));
  },
  search: async ({ entityId, query, asOf, codes }) => {
    const found = await regulations.searchCorpus({
      query,
      asOf,
      documentCodes: codes,
      scope: { entityId },
    });
    if (!found.ok) {
      if (found.error === 'embedding_unavailable') return err('unavailable');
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
});

export const corpusToday = todayIn(entityTimeZone);

export const composeCorpusOutbound = (config: {
  gemini: GeminiEmbedderOptions;
  sourceHosts: readonly string[];
}) => ({
  embedder: createGeminiEmbeddingModel(createGeminiEmbedder(config.gemini)),
  fetcher: createHttpsSourceFetcher({ allowedHosts: config.sourceHosts }),
});
