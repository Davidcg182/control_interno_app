import { createDatabase } from '@app/database/client';
import { createS3ObjectStorage } from '@app/storage/s3';
import { buildApp } from './app.ts';
import {
  auditFormsOf,
  auditRegulationsOf,
  composeAnnualAuditPlans,
  composeAuditPlan,
  composeAudits,
  composeChecklist,
  composeCorpusAdministration,
  composeCorpusOutbound,
  composeEntityAdministration,
  composeEntityDocuments,
  composeFormTemplates,
  composePlatform,
  composeRegulationRequests,
  composeRegulationSearch,
  composeReminders,
  identityAccountsOf,
  interactiveEmbeddingModel,
  noEmbeddingModel,
  pdfConverterOf,
  pendingEntityRequestsOf,
  planAdvisorOf,
  smtpMail,
} from './composition-root.ts';
import {
  loadAssistantConfig,
  loadConfig,
  loadIdentityAdminConfig,
  loadMailConfig,
  loadPdfConfig,
  loadRegulationsConfig,
} from './config.ts';
import { createOpenIdIdentityProvider } from './identity/openid-identity-provider.ts';

const config = loadConfig(process.env);
const mail = smtpMail(loadMailConfig(process.env));
const regulationsConfig = loadRegulationsConfig(process.env);
const assistantConfig = loadAssistantConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl);
const accounts = identityAccountsOf(loadIdentityAdminConfig(process.env));
const platform = composePlatform(db, mail, accounts);
const regulationRequests = composeRegulationRequests(db, platform);
const auditRegulations = auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel));
const audits = composeAudits(db, platform, auditRegulations);
const objectStorage = createS3ObjectStorage(regulationsConfig.objectStorage);
const pdf = pdfConverterOf(loadPdfConfig(process.env));
const formTemplates = composeFormTemplates(db, platform, objectStorage, pdf);
const outbound = { objectStorage, ...composeCorpusOutbound(regulationsConfig) };
const corpus = composeCorpusAdministration(db, platform, outbound, (error, { ingestionId }) => {
  app.log.error({ err: error, ingestionId }, 'Ingestion failed');
});
// The cause stays here: whoever asked only learns whether to try again.
const onAssistantFailure = (error: unknown) => {
  app.log.warn({ err: error }, 'The assistant failed');
};
const planRegulations = auditRegulationsOf(
  composeRegulationSearch(
    db,
    interactiveEmbeddingModel(regulationsConfig.gemini.apiKey, onAssistantFailure),
  ),
);
const app = buildApp({
  config,
  identityProvider: createOpenIdIdentityProvider({
    ...config.oidc,
    publicOrigin: config.publicOrigin,
  }),
  sessions: platform,
  accessPolicy: platform.accessPolicy,
  team: platform,
  operator: {
    ...platform,
    ...composeEntityAdministration(
      db,
      platform,
      pendingEntityRequestsOf(regulationRequests),
      accounts,
    ),
  },
  formTemplates,
  documents: composeEntityDocuments(db, platform, outbound),
  regulations: { ...corpus, ...regulationRequests },
  audits,
  checklist: composeChecklist(db, platform, auditRegulations, auditFormsOf(formTemplates)),
  auditPlan: composeAuditPlan(
    db,
    platform,
    planRegulations,
    auditFormsOf(formTemplates),
    objectStorage,
    planAdvisorOf(assistantConfig, onAssistantFailure),
    assistantConfig.backup && planAdvisorOf(assistantConfig.backup, onAssistantFailure),
  ),
  annualAuditPlans: composeAnnualAuditPlans(db, platform, objectStorage),
  reminders: composeReminders(db, audits, mail),
});

// Cloud Run sends SIGTERM before stopping the instance: finish in-flight requests, close
// the ingestions that die with the process, then the pool.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'Shutting down');
    void app
      .close()
      .then(() => corpus.interruptIngestions())
      .then(close)
      .then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
