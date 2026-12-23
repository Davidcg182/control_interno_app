import { createDatabase } from '@app/database/client';
import { buildApp } from './app.ts';
import {
  auditRegulationsOf,
  composeAudits,
  composePlatform,
  composeRegulationSearch,
  composeReminders,
  noEmbeddingModel,
  smtpMail,
} from './composition-root.ts';
import { loadConfig, loadMailConfig } from './config.ts';
import { createOpenIdIdentityProvider } from './identity/openid-identity-provider.ts';

const config = loadConfig(process.env);
const mail = smtpMail(loadMailConfig(process.env));
const { db, close } = createDatabase(config.databaseUrl);
const platform = composePlatform(db, mail);
const audits = composeAudits(
  db,
  platform,
  auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel)),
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
  operator: platform,
  audits,
  reminders: composeReminders(db, audits, mail),
});

// Cloud Run sends SIGTERM before stopping the instance: finish in-flight requests, then the pool.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'Shutting down');
    void app
      .close()
      .then(close)
      .then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
