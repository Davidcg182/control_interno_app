import { createDatabase } from '@app/database/client';
import { buildApp } from './app.ts';
import { composeAudits, composePlatform } from './composition-root.ts';
import { loadConfig } from './config.ts';
import { createOpenIdIdentityProvider } from './identity/openid-identity-provider.ts';

const config = loadConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl);
const platform = composePlatform(db);
const app = buildApp({
  config,
  identityProvider: createOpenIdIdentityProvider({
    ...config.oidc,
    publicOrigin: config.publicOrigin,
  }),
  sessions: platform,
  accessPolicy: platform.accessPolicy,
  audits: composeAudits(db, platform),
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
