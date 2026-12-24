import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { ok } from '@app/kernel/result';
import { and, asc, desc, eq, isNull, lte, type SQL, sql } from 'drizzle-orm';
import type { FormTemplateRepository, FormTemplateVersionView } from '../application/index.ts';
import { checkFormAnnulment, checkFormRegistration } from '../domain/form-template-version.ts';
import { formTemplateAnnulments, formTemplateVersions } from './platform.schema.ts';

const viewsWhere = (tx: EntityTransaction, entityId: string, condition?: SQL) =>
  tx
    .select({ version: formTemplateVersions, annulment: formTemplateAnnulments })
    .from(formTemplateVersions)
    .leftJoin(
      formTemplateAnnulments,
      and(
        eq(formTemplateAnnulments.entityId, formTemplateVersions.entityId),
        eq(formTemplateAnnulments.versionId, formTemplateVersions.id),
      ),
    )
    .where(and(eq(formTemplateVersions.entityId, entityId), condition));

type Row = Awaited<ReturnType<typeof viewsWhere>>[number];

const viewOf = ({ version, annulment }: Row): FormTemplateVersionView => ({
  id: version.id,
  entityId: version.entityId,
  code: version.code,
  formVersion: version.formVersion,
  title: version.title,
  effectiveFrom: version.effectiveFrom,
  schema: version.schema,
  design: {
    objectKey: version.designObjectKey,
    sha256: version.designSha256,
    sizeBytes: version.designSizeBytes,
  },
  ...(version.sourceFile === null ? {} : { sourceFile: version.sourceFile }),
  ...(version.registeredBy === null ? {} : { registeredBy: version.registeredBy }),
  ...(version.registeredByUserId === null
    ? {}
    : { registeredByUserId: version.registeredByUserId }),
  ...(annulment === null
    ? {}
    : {
        annulment: {
          id: annulment.id,
          entityId: annulment.entityId,
          versionId: annulment.versionId,
          annulledBy: annulment.annulledBy,
          annulledByUserId: annulment.annulledByUserId,
          note: annulment.note,
        },
      }),
});

const history = async (tx: EntityTransaction, entityId: string, code?: string) =>
  (
    await viewsWhere(tx, entityId, code ? eq(formTemplateVersions.code, code) : undefined).orderBy(
      asc(formTemplateVersions.code),
      asc(formTemplateVersions.effectiveFrom),
      asc(formTemplateVersions.registeredAt),
    )
  ).map(viewOf);

const findVersion = async (tx: EntityTransaction, entityId: string, versionId: string) => {
  const [row] = await viewsWhere(tx, entityId, eq(formTemplateVersions.id, versionId));
  return row ? viewOf(row) : null;
};

// One change per form at a time; released when the transaction ends.
const lockForm = (tx: EntityTransaction, entityId: string, code: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${entityId}:${code}`}, 0))`);

export function createDrizzleFormTemplateRepository(db: Database): FormTemplateRepository {
  return {
    list: (entityId, code) => withEntityContext(db, entityId, (tx) => history(tx, entityId, code)),
    find: (entityId, versionId) =>
      withEntityContext(db, entityId, (tx) => findVersion(tx, entityId, versionId)),
    save: (version) =>
      withEntityContext(db, version.entityId, async (tx) => {
        await lockForm(tx, version.entityId, version.code);
        const versions = await history(tx, version.entityId, version.code);
        if (versions.some((v) => v.id === version.id)) return ok(undefined);
        const allowed = checkFormRegistration(versions, version);
        if (!allowed.ok) return allowed;
        await tx.insert(formTemplateVersions).values({
          id: version.id,
          entityId: version.entityId,
          code: version.code,
          formVersion: version.formVersion,
          title: version.title,
          effectiveFrom: version.effectiveFrom,
          schema: { fields: version.schema.fields },
          designObjectKey: version.design.objectKey,
          designSha256: version.design.sha256,
          designSizeBytes: version.design.sizeBytes,
          sourceFile: version.sourceFile,
          registeredBy: version.registeredBy,
          registeredByUserId: version.registeredByUserId,
        });
        return ok(undefined);
      }),
    saveAnnulment: (annulment) =>
      withEntityContext(db, annulment.entityId, async (tx) => {
        const { entityId, versionId } = annulment;
        const version = await findVersion(tx, entityId, versionId);
        if (!version) return false;
        await lockForm(tx, entityId, version.code);
        const checked = checkFormAnnulment(await history(tx, entityId, version.code), annulment);
        if (!checked.ok || checked.value.status === 'repeated') return false;
        await tx.insert(formTemplateAnnulments).values(annulment);
        return true;
      }),
    findEffective: (entityId, code, on) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await viewsWhere(
          tx,
          entityId,
          and(
            eq(formTemplateVersions.code, code),
            lte(formTemplateVersions.effectiveFrom, on),
            isNull(formTemplateAnnulments.id),
          ),
        )
          .orderBy(desc(formTemplateVersions.effectiveFrom))
          .limit(1);
        return row ? viewOf(row) : null;
      }),
  };
}
