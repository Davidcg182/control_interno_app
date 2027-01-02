import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { AnnualAuditPlanRepository, AnnualPlanVersion } from '../application/index.ts';
import { checkAnnualPlanAnnulment, nextVersionOf } from '../domain/annual-audit-plan.ts';
import { annualAuditPlanAnnulments, annualAuditPlanVersions } from './audits.schema.ts';

const { year, version, objectKey, sha256, sizeBytes, uploadedBy, uploadedAt } =
  annualAuditPlanVersions;
const { versionId, reason, annulledBy, annulledAt } = annualAuditPlanAnnulments;

const versionsWhere = (
  tx: EntityTransaction,
  entityId: string,
  condition?: SQL,
): Promise<AnnualPlanVersion[]> =>
  tx
    .select({
      id: annualAuditPlanVersions.id,
      year,
      version,
      objectKey,
      sha256,
      sizeBytes,
      uploadedBy,
      uploadedAt,
      // null when nobody annulled it: none of its columns came.
      annulment: { id: annualAuditPlanAnnulments.id, versionId, reason, annulledBy, annulledAt },
    })
    .from(annualAuditPlanVersions)
    .leftJoin(
      annualAuditPlanAnnulments,
      and(
        eq(annualAuditPlanAnnulments.entityId, annualAuditPlanVersions.entityId),
        eq(versionId, annualAuditPlanVersions.id),
      ),
    )
    .where(and(eq(annualAuditPlanVersions.entityId, entityId), condition));

const ofYear = (tx: EntityTransaction, entityId: string, year: number) =>
  versionsWhere(tx, entityId, eq(annualAuditPlanVersions.year, year));

const findVersion = async (tx: EntityTransaction, entityId: string, versionId: string) =>
  (await versionsWhere(tx, entityId, eq(annualAuditPlanVersions.id, versionId)))[0] ?? null;

// One change to a year at a time; released when the transaction ends. The prefix keeps the key
// apart from the one of the forms.
const lockYear = (tx: EntityTransaction, entityId: string, year: number) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`annual-plan:${entityId}:${String(year)}`}, 0))`,
  );

export const createDrizzleAnnualAuditPlanRepository = (
  db: Database,
): AnnualAuditPlanRepository => ({
  list: (entityId) => withEntityContext(db, entityId, (tx) => versionsWhere(tx, entityId)),
  find: (entityId, versionId) =>
    withEntityContext(db, entityId, (tx) => findVersion(tx, entityId, versionId)),
  save: (entityId, version) =>
    withEntityContext(db, entityId, async (tx) => {
      await lockYear(tx, entityId, version.year);
      const history = await ofYear(tx, entityId, version.year);
      if (history.some((v) => v.id === version.id)) return;
      await tx
        .insert(annualAuditPlanVersions)
        .values({ ...version, entityId, version: nextVersionOf(history) });
    }),
  saveAnnulment: (entityId, annulment) =>
    withEntityContext(db, entityId, async (tx) => {
      const version = await findVersion(tx, entityId, annulment.versionId);
      if (!version) return false;
      await lockYear(tx, entityId, version.year);
      const checked = checkAnnualPlanAnnulment(await ofYear(tx, entityId, version.year), annulment);
      if (!checked.ok || checked.value.status === 'repeated') return false;
      await tx.insert(annualAuditPlanAnnulments).values({ ...checked.value.annulment, entityId });
      return true;
    }),
});
