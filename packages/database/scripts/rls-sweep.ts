import type pg from 'pg';

interface TableProtection {
  relname: string;
  rls_enabled: boolean;
  has_entity_policy: boolean;
}

// Walks the catalog rather than a list of known tables, so tables added later are covered.
export async function findUnprotectedTables(client: pg.Pool | pg.ClientBase): Promise<string[]> {
  const { rows } = await client.query<TableProtection>(
    `select c.relname,
            c.relrowsecurity as rls_enabled,
            exists (
              select 1 from pg_policy p
               where p.polrelid = c.oid
                 and concat(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid))
                     like '%app.entity_id%'
            ) as has_entity_policy
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attname = 'entity_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname`,
  );
  return rows.flatMap((table) => {
    if (!table.rls_enabled) {
      return [`${table.relname}: has entity_id but row level security is disabled`];
    }
    if (!table.has_entity_policy) {
      return [`${table.relname}: has entity_id but no policy reads app.entity_id`];
    }
    return [];
  });
}
