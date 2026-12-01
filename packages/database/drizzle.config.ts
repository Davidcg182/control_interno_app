import { defineConfig } from 'drizzle-kit';

// One migration history for every module (D0-4). Migrations run through scripts/migrate.ts,
// never drizzle-kit migrate/push, so the owner credentials stay out of this file.
export default defineConfig({
  dialect: 'postgresql',
  schema: '../../modules/*/infrastructure/**/*.schema.ts',
  out: './migrations',
});
