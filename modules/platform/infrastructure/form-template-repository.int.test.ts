import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { provisionEntity } from '../application/index.ts';
import { FormSchema } from '../domain/form-schema.ts';
import { formTemplateObjectKey, FormTemplateVersion } from '../domain/form-template-version.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleFormTemplateRepository } from './drizzle-form-template-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const templates = createDrizzleFormTemplateRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

async function newEntity(): Promise<string> {
  const entity = await provisionEntity(
    { entities: createDrizzleEntityRepository(db), catalogs: [], defaultRoles: [] },
    { name: 'Alcaldía' },
  );
  if (!entity.ok) throw new Error(entity.error);
  return entity.value.entityId;
}

const fields = [
  { name: 'auditTitle', kind: 'text' },
  { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
] as const;

function versionOf(entityId: string, formVersion: string, effectiveFrom: string) {
  const schema = FormSchema.create({ fields });
  if (!schema.ok) throw new Error(schema.error);
  const id = newId();
  const version = FormTemplateVersion.create({
    id,
    entityId,
    code: 'FO-EM-05',
    formVersion,
    title: 'Informe de auditoría',
    effectiveFrom,
    schema: schema.value,
    design: {
      objectKey: formTemplateObjectKey(entityId, id),
      sha256: 'a'.repeat(64),
      sizeBytes: 1234,
    },
  });
  if (!version.ok) throw new Error(version.error);
  return version.value;
}

const countOf = async (entityId: string) => {
  const { rows } = await owner.query<{ n: number }>(
    'select count(*)::int as n from form_template_versions where entity_id = $1',
    [entityId],
  );
  return rows[0]?.n;
};

describe('Drizzle form template repository', () => {
  it('saves a version and reads it back as the effective one', async () => {
    const entityId = await newEntity();
    const version = versionOf(entityId, '02', '2024-09-09');

    expect(await templates.save(version)).toEqual({ ok: true, value: undefined });

    expect(await templates.findEffective(entityId, 'FO-EM-05', '2024-09-09')).toEqual({
      id: version.id,
      entityId,
      code: 'FO-EM-05',
      formVersion: '02',
      title: 'Informe de auditoría',
      effectiveFrom: '2024-09-09',
      schema: { fields },
      design: version.design,
    });
  });

  it('returns the version of greatest effective date on or before the date, or nothing', async () => {
    const entityId = await newEntity();
    await templates.save(versionOf(entityId, '01', '2023-01-15'));
    await templates.save(versionOf(entityId, '02', '2024-09-09'));

    const on = (date: string) =>
      templates.findEffective(entityId, 'FO-EM-05', date).then((v) => v?.formVersion ?? null);

    expect(await on('2023-01-14')).toBeNull();
    expect(await on('2024-09-08')).toBe('01');
    expect(await on('2030-01-01')).toBe('02');
  });

  it('rejects a repeated official version or effective date by their constraints', async () => {
    const entityId = await newEntity();
    await templates.save(versionOf(entityId, '02', '2024-09-09'));

    expect(await templates.save(versionOf(entityId, '02', '2025-01-01'))).toEqual({
      ok: false,
      error: 'duplicate_version',
    });
    expect(await templates.save(versionOf(entityId, '03', '2024-09-09'))).toEqual({
      ok: false,
      error: 'duplicate_effective_date',
    });
    expect(await countOf(entityId)).toBe(1);
  });

  it('saves the same version id twice as one row (a retry)', async () => {
    const entityId = await newEntity();
    const version = versionOf(entityId, '02', '2024-09-09');

    await templates.save(version);
    expect(await templates.save(version)).toEqual({ ok: true, value: undefined });

    expect(await countOf(entityId)).toBe(1);
  });

  it('keeps the versions of two entities apart, even with the filter left out (RLS)', async () => {
    const entityA = await newEntity();
    const entityB = await newEntity();
    await templates.save(versionOf(entityA, '02', '2024-09-09'));

    expect(await templates.findEffective(entityB, 'FO-EM-05', '2030-01-01')).toBeNull();
    const unfiltered = await withEntityContext(db, entityB, (tx) =>
      tx.execute(sql`select count(*)::int as n from form_template_versions`, 'objects'),
    );
    expect(unfiltered).toEqual([{ n: 0 }]);
    // The same version and date in another entity are not duplicates.
    expect((await templates.save(versionOf(entityB, '02', '2024-09-09'))).ok).toBe(true);
  });

  describe('form_template_versions is append-only', () => {
    it.each([
      [
        'UPDATE',
        (id: string) => sql`update form_template_versions set title = 'x' where id = ${id}`,
      ],
      ['DELETE', (id: string) => sql`delete from form_template_versions where id = ${id}`],
      ['TRUNCATE', () => sql`truncate form_template_versions`],
    ])('rejects %s from app_runtime for lack of privilege (42501)', async (_c, statement) => {
      const entityId = await newEntity();
      const version = versionOf(entityId, '02', '2024-09-09');
      await templates.save(version);

      await expect(
        withEntityContext(db, entityId, (tx) => tx.execute(statement(version.id))),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      expect(await countOf(entityId)).toBe(1);
    });

    it.each([
      ['UPDATE', `update form_template_versions set title = 'x' where id = $1`],
      ['DELETE', 'delete from form_template_versions where id = $1'],
      ['TRUNCATE', 'truncate form_template_versions'],
    ])('rejects %s from the owner through the trigger (2F003)', async (_c, statement) => {
      const entityId = await newEntity();
      const version = versionOf(entityId, '02', '2024-09-09');
      await templates.save(version);

      await expect(
        owner.query(statement, statement.includes('$1') ? [version.id] : []),
      ).rejects.toMatchObject({ code: '2F003', message: 'form_template_versions is append-only' });
      expect(await countOf(entityId)).toBe(1);
    });
  });
});
