import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { bootstrapRoles } from '../scripts/bootstrap-roles.ts';
import { runMigrations } from '../scripts/migrate.ts';
import { verifyRoles } from '../scripts/verify-roles.ts';

// Same image as compose.yaml: tests run against the server the app runs on.
const image = 'pgvector/pgvector:0.8.7-pg18';
const expectedMajorVersion = 18;
const packageRoot = resolve(import.meta.dirname, '..');

declare module 'vitest' {
  export interface ProvidedContext {
    superuserUrl: string;
    ownerUrl: string;
    runtimeUrl: string;
  }
}

async function startContainer(ownerPassword: string): Promise<StartedPostgreSqlContainer> {
  try {
    return await new PostgreSqlContainer(image)
      .withDatabase('postgres')
      .withUsername('postgres')
      .withPassword(randomBytes(16).toString('hex'))
      .withEnvironment({ APP_OWNER_PASSWORD: ownerPassword })
      .withCopyFilesToContainer([
        {
          source: resolve(packageRoot, 'docker/init/01-owner.sh'),
          target: '/docker-entrypoint-initdb.d/01-owner.sh',
          mode: 0o755,
        },
      ])
      .start();
  } catch (error) {
    throw new Error(
      'Integration tests need a running Docker daemon to start Postgres (Testcontainers).',
      { cause: error },
    );
  }
}

async function assertMajorVersion(superuserUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl });
  await client.connect();
  const { rows } = await client.query<{ major: number }>(
    `select current_setting('server_version_num')::int / 10000 as major`,
  );
  await client.end();
  const major = rows[0]?.major;
  if (major !== expectedMajorVersion) {
    throw new Error(`Expected Postgres ${String(expectedMajorVersion)}, got ${String(major)}`);
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const ownerPassword = randomBytes(16).toString('hex');
  const container = await startContainer(ownerPassword);
  const server = `${container.getHost()}:${String(container.getPort())}`;
  const superuserUrl = container.getConnectionUri();
  const ownerUrl = `postgres://app_owner:${ownerPassword}@${server}/control_interno`;
  const runtimeUrl = `postgres://app_runtime:${randomBytes(16).toString('hex')}@${server}/control_interno`;

  await assertMajorVersion(superuserUrl);
  await bootstrapRoles(ownerUrl, runtimeUrl);
  await runMigrations(ownerUrl, { migrationsFolder: resolve(packageRoot, 'migrations') });
  await runMigrations(ownerUrl, {
    migrationsFolder: resolve(packageRoot, 'test/fixtures/migrations'),
    migrationsTable: '__drizzle_fixture_migrations',
  });
  const problems = await verifyRoles(ownerUrl, runtimeUrl);
  if (problems.length > 0) throw new Error(`verify-roles failed:\n${problems.join('\n')}`);

  project.provide('superuserUrl', superuserUrl);
  project.provide('ownerUrl', ownerUrl);
  project.provide('runtimeUrl', runtimeUrl);

  return async () => {
    await container.stop();
  };
}
