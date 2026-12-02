import { createDatabase, type Database } from '@app/database/client';
import { composePlatform } from '../src/composition-root.ts';

// A fixed id makes the seed idempotent without listing entities, which app_runtime cannot do.
export const developmentEntityId = '00000000-0000-7000-8000-000000000001';

// Goes through the use cases as app_runtime, so the seed takes the application's path and RLS.
export async function seedDevelopment(db: Database): Promise<'created' | 'already_present'> {
  const platform = composePlatform(db);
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
  if (!url) throw new Error('Missing environment variable DATABASE_URL (see .env.example)');
  const { db, close } = createDatabase(url);
  try {
    const outcome = await seedDevelopment(db);
    console.log(`Development entity ${developmentEntityId}: ${outcome}`);
  } finally {
    await close();
  }
}
