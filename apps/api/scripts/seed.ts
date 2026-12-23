import { createDatabase, type Database } from '@app/database/client';
import { operatorEntityId } from '@app/platform/application';
import { composePlatform, noMail, operatorRole } from '../src/composition-root.ts';

// A fixed id makes the seed idempotent without listing entities, which app_runtime cannot do.
export const developmentEntityId = '00000000-0000-7000-8000-000000000001';

// Same ids as the users of infra/keycloak/dev/control-interno-realm.json. The realm's "nuevo" is
// left out on purpose: it plays the person nobody has registered.
export const developmentUsers = [
  {
    username: 'jefe',
    displayName: 'Jefe de desarrollo',
    role: 'Jefe de Control',
    subject: 'c4a7f9d3-2b8e-4f16-a053-9d6c1e7b4a32',
  },
  {
    username: 'auditor',
    displayName: 'Auditor de desarrollo',
    role: 'Auditor',
    subject: '3f6c1a52-7d0e-4b8a-9c41-2e5f8d7a6b10',
  },
  {
    username: 'auxiliar',
    displayName: 'Auxiliar de desarrollo',
    role: 'Auxiliar',
    subject: '8b1d4e2a-6c3f-4a9b-b7d5-1f0e9c8a7b21',
  },
] as const;

// Lives in the operators' internal entity, not in the development one.
export const developmentOperator = {
  username: 'operador',
  displayName: 'Operador de desarrollo',
  role: operatorRole.name,
  subject: '2d7e6b84-91af-4c35-8e02-6a4b9f1c3d58',
};

type Outcome = 'created' | 'already_present';

// Goes through the use cases as app_runtime, so the seed takes the application's path and RLS.
export async function seedDevelopment(
  db: Database,
  issuer: string,
): Promise<{ entity: Outcome; users: Outcome[]; operator: Outcome }> {
  const platform = composePlatform(db, noMail);
  const entity = await seedEntity(platform);
  const users: Outcome[] = [];
  for (const user of developmentUsers) {
    users.push(await seedUser(platform, developmentEntityId, issuer, user));
  }
  await platform.ensureOperatorEntity();
  const operator = await seedUser(platform, operatorEntityId, issuer, developmentOperator);
  return { entity, users, operator };
}

async function seedUser(
  platform: ReturnType<typeof composePlatform>,
  entityId: string,
  issuer: string,
  user: { username: string; displayName: string; role: string; subject: string },
): Promise<Outcome> {
  const { username, displayName, role, subject } = user;
  const roleId = await platform.roleIdByName({ entityId, name: role });
  if (!roleId) throw new Error(`Entity ${entityId} has no role ${role}`);
  const registered = await platform.registerUser({
    entityId,
    displayName,
    email: `${username}@control-interno.test`,
    issuer,
    subject,
    roleId,
  });
  if (registered.ok) return 'created';
  // The email is checked before the identity: either one means the user is already there.
  if (
    registered.error === 'email_already_registered' ||
    registered.error === 'identity_already_linked'
  ) {
    return 'already_present';
  }
  throw new Error(`Development user ${username} rejected: ${registered.error}`);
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
    developmentUsers.forEach((user, index) => {
      console.log(`Development user ${user.username}: ${String(outcome.users[index])}`);
    });
    console.log(`Development operator ${developmentOperator.username}: ${outcome.operator}`);
  } finally {
    await close();
  }
}
