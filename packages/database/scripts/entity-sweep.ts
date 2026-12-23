import type pg from 'pg';

// The only tables shared by every entity: the national regulatory corpus, append-only.
// Why: docs/diseno/014-F0-10-corpus-normativo.md.
export const tablesWithoutEntity = [
  'corpus_chunk_embeddings',
  'corpus_chunks',
  'corpus_source_retirements',
  'corpus_sources',
  'corpus_version_approvals',
  'corpus_version_dismissals',
  'corpus_versions',
] as const;

// Walks the catalog, like the RLS sweep, so a table added later without entity_id is caught.
export async function findTablesWithoutEntity(client: pg.Pool | pg.ClientBase): Promise<string[]> {
  const { rows } = await client.query<{ relname: string }>(
    `select c.relname
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and not exists (
          select 1 from pg_attribute a
           where a.attrelid = c.oid and a.attname = 'entity_id' and not a.attisdropped
        )
        and c.relname <> all($1::text[])
      order by c.relname`,
    [tablesWithoutEntity],
  );
  return rows.map(
    (t) => `${t.relname}: has no entity_id and is not in the closed list of shared tables`,
  );
}
