import { createDatabase, type Database } from '@app/database/client';
import { composePlatform } from '../src/composition-root.ts';

// A fixed id makes the seed idempotent without listing entities, which app_runtime cannot do.
export const developmentEntityId = '00000000-0000-7000-8000-000000000001';
// Same id as the user "auditor" of infra/keycloak/dev/control-interno-realm.json.
export const developmentAuditorSubject = '3f6c1a52-7d0e-4b8a-9c41-2e5f8d7a6b10';

type Outcome = 'created' | 'already_present';

// Goes through the use cases as app_runtime, so the seed takes the application's path and RLS.
export async function seedDevelopment(
  db: Database,
  issuer: string,
): Promise<{ entity: Outcome; auditor: Outcome }> {
  const platform = composePlatform(db);
  const entity = await seedEntity(platform);
  const roleId = await platform.roleIdByName({ entityId: developmentEntityId, name: 'Auditor' });
  if (!roleId) throw new Error('Development entity has no Auditor role');
  const registered = await platform.registerUser({
    entityId: developmentEntityId,
    displayName: 'Auditor de desarrollo',
    email: 'auditor@control-interno.test',
    issuer,
    subject: developmentAuditorSubject,
    roleIds: [roleId],
  });
  if (!registered.ok && registered.error !== 'identity_already_linked') {
    throw new Error(`Development auditor rejected: ${registered.error}`);
  }
  return { entity, auditor: registered.ok ? 'created' : 'already_present' };
}

async function seedEntity(platform: ReturnType<typeof composePlatform>): Promise<Outcome> {
  if (await platform.entityExists(developmentEntityId)) return 'already_present';
  const result = await platform.provisionEntity({
    name: 'Alcaldía de desarrollo',
    entityId: developmentEntityId,
  });
  if (!result.ok) throw new Error(`Development entity rejected: ${result.error}`);
  return 'created';
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  const issuer = process.env.OIDC_ISSUER_URL;
  if (!url || !issuer) {
    throw new Error('Missing DATABASE_URL or OIDC_ISSUER_URL (see .env.example)');
  }
  const { db, close } = createDatabase(url);
  try {
    const outcome = await seedDevelopment(db, issuer);
    console.log(`Development entity ${developmentEntityId}: ${outcome.entity}`);
    console.log(`Development auditor ${developmentAuditorSubject}: ${outcome.auditor}`);
  } finally {
    await close();
  }
}
