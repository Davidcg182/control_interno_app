import { type SQL, sql } from 'drizzle-orm';

// Drizzle renders an array as a parenthesized list of parameters; an empty list matches nothing.
const codeFilter = (documentCodes?: readonly string[]) => {
  if (!documentCodes) return sql``;
  return documentCodes.length > 0 ? sql`and s.code in ${[...documentCodes]}` : sql`and false`;
};

// The version effective on asOf per source: its approval of greatest effective date on or
// before asOf. Shared by the catalog and the retriever so both read the same versions.
export const effectiveVersions = (asOf: string, documentCodes?: readonly string[]): SQL => sql`
  effective as (
    select distinct on (a.source_id) a.source_id, a.version_id, a.effective_from
      from corpus_version_approvals a
      join corpus_sources s on s.id = a.source_id
     where a.effective_from <= ${asOf}::date
       ${codeFilter(documentCodes)}
     order by a.source_id, a.effective_from desc
  )`;
