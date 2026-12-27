import { createDatabase } from '@app/database/client';
import { createS3ObjectStorage } from '@app/storage/s3';
import { buildApp } from './app.ts';
import {
  auditRegulationsOf,
  composeAudits,
  composeCorpusAdministration,
  composeCorpusOutbound,
  composeEntityDocuments,
  composeFormTemplates,
  composePlatform,
  composeRegulationRequests,
  composeRegulationSearch,
  composeReminders,
  identityAccountsOf,
  noEmbeddingModel,
  smtpMail,
} from './composition-root.ts';
import {
  loadConfig,
  loadIdentityAdminConfig,
  loadMailConfig,
  loadRegulationsConfig,
} from './config.ts';
import { createOpenIdIdentityProvider } from './identity/openid-identity-provider.ts';

const config = loadConfig(process.env);
const mail = smtpMail(loadMailConfig(process.env));
const regulationsConfig = loadRegulationsConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl);
const platform = composePlatform(
  db,
  mail,
  identityAccountsOf(loadIdentityAdminConfig(process.env)),
);
const audits = composeAudits(
  db,
  platform,
  auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel)),
);
const objectStorage = createS3ObjectStorage(regulationsConfig.objectStorage);
const outbound = { objectStorage, ...composeCorpusOutbound(regulationsConfig) };
const corpus = composeCorpusAdministration(db, platform, outbound, (error, { ingestionId }) => {
  app.log.error({ err: error, ingestionId }, 'Ingestion failed');
});
const app = buildApp({
  config,
  identityProvider: createOpenIdIdentityProvider({
    ...config.oidc,
    publicOrigin: config.publicOrigin,
  }),
  sessions: platform,
  accessPolicy: platform.accessPolicy,
  team: platform,
  operator: platform,
  formTemplates: composeFormTemplates(db, platform, objectStorage),
  documents: composeEntityDocuments(db, platform, outbound),
  regulations: { ...corpus, ...composeRegulationRequests(db, platform) },
  audits,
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
