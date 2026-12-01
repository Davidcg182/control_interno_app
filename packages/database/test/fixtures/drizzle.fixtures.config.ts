import { defineConfig } from 'drizzle-kit';

// Test-only history, applied by the integration harness with its own migrations table.
export default defineConfig({
  dialect: 'postgresql',
  schema: './test/fixtures/isolation-probe.schema.ts',
  out: './test/fixtures/migrations',
});
