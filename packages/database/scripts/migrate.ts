import { resolve } from 'node:path';
import type { MigrationConfig } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from '../src/client.ts';
import { requiredEnv } from './env.ts';

export async function runMigrations(ownerUrl: string, config: MigrationConfig): Promise<void> {
  const { db, close } = createDatabase(ownerUrl);
  try {
    await migrate(db, config);
  } finally {
    await close();
  }
}

if (import.meta.main) {
  await runMigrations(requiredEnv('DATABASE_OWNER_URL'), {
    migrationsFolder: resolve(import.meta.dirname, '../migrations'),
  });
  console.log('Migrations applied');
}
