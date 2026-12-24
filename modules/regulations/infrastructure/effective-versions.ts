import { type SQL, sql } from 'drizzle-orm';

// Drizzle renders an array as a parenthesized list of parameters; an empty list matches nothing.
const codeFilter = (column: SQL, documentCodes?: readonly string[]) => {
  if (!documentCodes) return sql``;
  return documentCodes.length > 0 ? sql`and ${column} in ${[...documentCodes]}` : sql`and false`;
};

// The version effective on asOf per source: its approval of greatest effective date on or
// before asOf, unless a later retirement on or before asOf took the source out (retirement.ts).
// Shared by the catalog and the retriever so both read the same versions.
export const effectiveVersions = (asOf: string, documentCodes?: readonly string[]): SQL => sql`
  latest_approval as (
    select distinct on (a.source_id) a.source_id, a.version_id, a.effective_from
      from corpus_version_approvals a
      join corpus_sources s on s.id = a.source_id
     where a.effective_from <= ${asOf}::date
       ${codeFilter(sql`s.code`, documentCodes)}
     order by a.source_id, a.effective_from desc
  ),
  effective as (
    select l.* from latest_approval l
     where not exists (
       select 1 from corpus_source_retirements r
        where r.source_id = l.source_id and r.retired_from <= ${asOf}::date
          and r.retired_from > l.effective_from)
  )`;

// An annulled event of an entity document counts nowhere.
export const isLive = (entityId: string, sameEvent: SQL): SQL => sql`not exists (
  select 1 from entity_document_annulments a where a.entity_id = ${entityId} and ${sameEvent})`;

// The same rule for the documents of one entity, whose versions carry their own effective date.
// The explicit entity_id filter is the first barrier; RLS under withEntityContext is the second.
export const effectiveDocumentVersions = (
  entityId: string,
  asOf: string,
  documentCodes?: readonly string[],
): SQL => sql`
  latest_version as (
    select distinct on (v.document_id) v.document_id, v.id as version_id, v.effective_from,
           v.official_version, v.source_file, d.code, d.title
      from entity_document_versions v
      join entity_documents d on d.id = v.document_id and d.entity_id = v.entity_id
     where v.entity_id = ${entityId} and v.effective_from <= ${asOf}::date
       and ${isLive(entityId, sql`a.version_id = v.id`)}
       ${codeFilter(sql`d.code`, documentCodes)}
     order by v.document_id, v.effective_from desc
  ),
  document_effective as (
    select l.* from latest_version l
     where not exists (
       select 1 from entity_document_retirements r
        where r.entity_id = ${entityId} and r.document_id = l.document_id
          and r.retired_from <= ${asOf}::date and r.retired_from > l.effective_from
          and ${isLive(entityId, sql`a.retirement_id = r.id`)})
  )`;
