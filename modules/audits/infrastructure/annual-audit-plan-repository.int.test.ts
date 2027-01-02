import { withEntityContext } from '@app/database/client';
import {
  newEntityId,
  ownerPool,
  ownerQueryWithoutLockWaits,
  runtimeDatabase,
} from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDrizzleAnnualAuditPlanRepository } from './drizzle-annual-audit-plan-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const plans = createDrizzleAnnualAuditPlanRepository(db);
const head = newId();
const tables = ['annual_audit_plan_versions', 'annual_audit_plan_annulments'];

afterAll(async () => {
  await close();
  await owner.end();
});

const fileOf = (id: string) => ({
  objectKey: `annual-plans/${id}.pdf`,
  sha256: 'a'.repeat(64),
  sizeBytes: 1234,
});
const planOf = (year = 2026, id = newId()) => ({ id, year, uploadedBy: head, ...fileOf(id) });
const annulmentOf = (versionId: string) => ({
  id: newId(),
  versionId,
  reason: 'Se subió el archivo equivocado',
  annulledBy: head,
});

async function saved(entityId: string, year?: number) {
  const plan = planOf(year);
  await plans.save(entityId, plan);
  return plan;
}

const numbersOf = async (entityId: string) =>
  (await plans.list(entityId)).map((v) => [v.year, v.version]).sort();

describe('Drizzle annual audit plan repository', () => {
  it('numbers the versions of each year, and reads them back', async () => {
    const entityId = newEntityId();
    const first = await saved(entityId);
    await saved(entityId, 2025);
    await saved(entityId);

    expect(await numbersOf(entityId)).toEqual([
      [2025, 1],
      [2026, 1],
      [2026, 2],
    ]);
    expect(await plans.find(entityId, first.id)).toEqual({
      ...first,
      version: 1,
      uploadedAt: expect.any(Date) as unknown,
      annulment: null,
    });
    expect(await plans.find(entityId, newId())).toBeNull();
  });

  it('keeps one version when the same id is saved twice, also at once (CA8)', async () => {
    const entityId = newEntityId();
    const plan = planOf();

    await Promise.all([plans.save(entityId, plan), plans.save(entityId, plan)]);
    await plans.save(entityId, plan);

    expect(await numbersOf(entityId)).toEqual([[2026, 1]]);
  });

  it('keeps every simultaneous upload, with consecutive numbers (CA9)', async () => {
    const entityId = newEntityId();

    await Promise.all(Array.from({ length: 5 }, () => saved(entityId)));

    expect(await numbersOf(entityId)).toEqual([1, 2, 3, 4, 5].map((n) => [2026, n]));
  });

  it('annuls only the last live version, once, and never reuses its number (CA3, CA9)', async () => {
    const entityId = newEntityId();
    const first = await saved(entityId);
    const second = await saved(entityId);
    const annulments = [annulmentOf(second.id), annulmentOf(second.id)];

    expect(await plans.saveAnnulment(entityId, annulmentOf(first.id))).toBe(false);
    const answers = await Promise.all(annulments.map((a) => plans.saveAnnulment(entityId, a)));

    expect(answers.toSorted()).toEqual([false, true]);
    expect((await plans.find(entityId, second.id))?.annulment).toEqual({
      ...annulments[answers.indexOf(true)],
      annulledAt: expect.any(Date) as unknown,
    });
    await saved(entityId);
    expect(await numbersOf(entityId)).toEqual([1, 2, 3].map((n) => [2026, n]));
    expect(await plans.saveAnnulment(entityId, annulmentOf(newId()))).toBe(false);
  });

  it('keeps two entities apart, even with the filter left out (RLS, CA7)', async () => {
    const [entityA, entityB] = [newEntityId(), newEntityId()];
    const plan = await saved(entityA);

    expect(await plans.list(entityB)).toEqual([]);
    expect(await plans.find(entityB, plan.id)).toBeNull();
    expect(await plans.saveAnnulment(entityB, annulmentOf(plan.id))).toBe(false);
    await plans.saveAnnulment(entityA, annulmentOf(plan.id));
    for (const table of tables) {
      const unfiltered = await withEntityContext(db, entityB, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table}`), 'objects'),
      );
      expect(unfiltered).toEqual([{ n: 0 }]);
    }
  });

  it('cannot point an annulment at the version of another entity', async () => {
    const [entityA, entityB] = [newEntityId(), newEntityId()];
    const plan = await saved(entityA);

    await expect(
      owner.query(
        `insert into annual_audit_plan_annulments (id, entity_id, version_id, reason, annulled_by)
         values ($1, $2, $3, 'un motivo suficiente', $4)`,
        [newId(), entityB, plan.id, head],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it.each([
    ...tables.map((table) => [`update ${table} set entity_id = entity_id`]),
    ...tables.map((table) => [`delete from ${table}`]),
    ...tables.map((table) => [`truncate ${table} cascade`]),
  ])('is append-only, for the app and for the owner: %s (CA11)', async (statement) => {
    const entityId = newEntityId();
    const plan = await saved(entityId);
    await plans.saveAnnulment(entityId, annulmentOf(plan.id));

    await expect(
      withEntityContext(db, entityId, (tx) => tx.execute(sql.raw(statement))),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(ownerQueryWithoutLockWaits(owner, statement)).rejects.toMatchObject({
      code: '2F003',
    });
  });
});
