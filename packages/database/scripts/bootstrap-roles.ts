import pg from 'pg';
import { requiredEnv } from './env.ts';

const runtimeRole = 'app_runtime';
const createAttributes = 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT';
// A CREATEROLE owner may only change attributes it holds itself, so an existing role is
// re-aligned on these alone; verify-roles catches SUPERUSER or BYPASSRLS set by someone else.
const alterAttributes = 'LOGIN NOCREATEROLE NOINHERIT';

export async function bootstrapRoles(ownerUrl: string, runtimeUrl: string): Promise<void> {
  const { username, password } = new URL(runtimeUrl);
  if (decodeURIComponent(username) !== runtimeRole) {
    throw new Error(`DATABASE_URL must log in as ${runtimeRole}`);
  }
  if (!password) throw new Error(`DATABASE_URL must carry the ${runtimeRole} password`);

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [
      runtimeRole,
    ]);
    const statement = rowCount
      ? `ALTER ROLE ${runtimeRole} ${alterAttributes}`
      : `CREATE ROLE ${runtimeRole} ${createAttributes}`;
    await client.query(
      `${statement} PASSWORD ${client.escapeLiteral(decodeURIComponent(password))}`,
    );
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  await bootstrapRoles(requiredEnv('DATABASE_OWNER_URL'), requiredEnv('DATABASE_URL'));
  console.log(`Role ${runtimeRole} is ready`);
}
