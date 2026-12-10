import pg from 'pg';
import { findTablesWithoutEntity } from './entity-sweep.ts';
import { requiredEnv } from './env.ts';
import { findUnsafeFunctions } from './function-sweep.ts';
import { findUnprotectedTables } from './rls-sweep.ts';

interface LoginRole {
  rolname: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
}

async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// Asks the server who each URL logs in as: the variable names prove nothing.
export async function verifyRoles(ownerUrl: string, runtimeUrl: string): Promise<string[]> {
  const { ownerRole, unprotectedTables, tablesWithoutEntity, unsafeFunctions } = await withClient(
    ownerUrl,
    async (client) => {
      const { rows } = await client.query<{ current_user: string }>('select current_user');
      return {
        ownerRole: rows[0]?.current_user,
        unprotectedTables: await findUnprotectedTables(client),
        tablesWithoutEntity: await findTablesWithoutEntity(client),
        unsafeFunctions: await findUnsafeFunctions(client),
      };
    },
  );
  const { role, ownedTables } = await withClient(runtimeUrl, async (client) => {
    const roles = await client.query<LoginRole>(
      'select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user',
    );
    const tables = await client.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
          and c.relowner = (select oid from pg_roles where rolname = current_user)
        order by c.relname`,
    );
    return { role: roles.rows[0], ownedTables: tables.rows.map((t) => t.relname) };
  });
  if (!role) throw new Error('DATABASE_URL logs in as a role missing from pg_roles');

  const subject = `DATABASE_URL logs in as ${role.rolname}`;
  return [
    ...(role.rolname === ownerRole ? [`${subject}, the same role as DATABASE_OWNER_URL`] : []),
    ...(role.rolsuper ? [`${subject}, a superuser: RLS never applies to it`] : []),
    ...(role.rolbypassrls ? [`${subject}, which has BYPASSRLS`] : []),
    ...ownedTables.map((table) => `${subject}, which owns ${table}: owners bypass RLS`),
    ...unprotectedTables,
    ...tablesWithoutEntity,
    ...unsafeFunctions,
  ];
}

if (import.meta.main) {
  const problems = await verifyRoles(
    requiredEnv('DATABASE_OWNER_URL'),
    requiredEnv('DATABASE_URL'),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log('Roles verified: the application role is subject to RLS');
}
