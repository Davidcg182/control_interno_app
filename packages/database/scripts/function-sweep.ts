import type pg from 'pg';

interface DefinerFunction {
  proname: string;
  fixed_search_path: boolean;
  public_execute: boolean;
}

// A SECURITY DEFINER function runs with its owner's rights, which bypass RLS: it must not resolve
// names through a caller-controlled search_path, nor be callable by every role.
export async function findUnsafeFunctions(client: pg.Pool | pg.ClientBase): Promise<string[]> {
  const { rows } = await client.query<DefinerFunction>(
    `select p.proname,
            exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') as fixed_search_path,
            has_function_privilege('public', p.oid, 'execute') as public_execute
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
      order by p.proname`,
  );
  return rows.flatMap((fn) => [
    ...(fn.fixed_search_path
      ? []
      : [`${fn.proname}: SECURITY DEFINER function without a fixed search_path`]),
    ...(fn.public_execute ? [`${fn.proname}: SECURITY DEFINER function executable by PUBLIC`] : []),
  ]);
}
