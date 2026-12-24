import { withEntityContext } from '@app/database/client';
import { ownerPool, ownerQueryWithoutLockWaits, runtimeDatabase } from '@app/database/testing';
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

const headId = '0190f3c1-0000-7000-8000-0000000000a1';
const fields = [
  { name: 'auditTitle', kind: 'text' },
  { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
] as const;

function versionOf(
  entityId: string,
  formVersion: string,
  effectiveFrom: string,
  code = 'FO-EM-05',
) {
  const schema = FormSchema.create({ fields });
  if (!schema.ok) throw new Error(schema.error);
  const id = newId();
  const version = FormTemplateVersion.create({
    id,
    entityId,
    code,
    formVersion,
    title: 'Informe de auditoría',
    effectiveFrom,
    schema: schema.value,
    design: {
      objectKey: formTemplateObjectKey(entityId, id),
      sha256: 'a'.repeat(64),
      sizeBytes: 1234,
    },
    sourceFile: 'FO-EM-05.docx',
    registeredBy: 'Ana Jefa',
    registeredByUserId: headId,
  });
  if (!version.ok) throw new Error(version.error);
  return version.value;
}

const annulmentOf = (version: FormTemplateVersion) => ({
  id: newId(),
  entityId: version.entityId,
  versionId: version.id,
  annulledBy: 'Ana Jefa',
  annulledByUserId: headId,
  note: 'Archivo equivocado',
});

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
      sourceFile: 'FO-EM-05.docx',
      registeredBy: 'Ana Jefa',
      registeredByUserId: headId,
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

  it('rejects a repeated official version or effective date of a live version', async () => {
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

  it('lists every version, annulled ones too, by code and effective date, and finds one', async () => {
    const entityId = await newEntity();
    const second = versionOf(entityId, '02', '2024-09-09');
    const first = versionOf(entityId, '01', '2023-01-15');
    const other = versionOf(entityId, '01', '2020-01-01', 'FO-DE-01');
    for (const version of [second, first, other]) await templates.save(version);
    const annulment = annulmentOf(second);

    expect(await templates.saveAnnulment(annulment)).toBe(true);

    const listed = await templates.list(entityId);
    expect(listed.map((v) => [v.code, v.formVersion])).toEqual([
      ['FO-DE-01', '01'],
      ['FO-EM-05', '01'],
      ['FO-EM-05', '02'],
    ]);
    expect(listed.map((v) => v.annulment)).toEqual([undefined, undefined, annulment]);
    expect((await templates.list(entityId, 'FO-DE-01')).map((v) => v.id)).toEqual([other.id]);
    expect(await templates.find(entityId, second.id)).toEqual(listed[2]);
    expect(await templates.find(entityId, newId())).toBeNull();
  });

  it('is governed by the previous version after an annulment, and takes the same number again (CA7)', async () => {
    const entityId = await newEntity();
    await templates.save(versionOf(entityId, '01', '2023-01-15'));
    const wrong = versionOf(entityId, '02', '2024-09-09');
    await templates.save(wrong);

    await templates.saveAnnulment(annulmentOf(wrong));

    const effective = () => templates.findEffective(entityId, 'FO-EM-05', '2025-01-01');
    expect((await effective())?.formVersion).toBe('01');
    const corrected = versionOf(entityId, '02', '2024-09-09');
    expect(await templates.save(corrected)).toEqual({ ok: true, value: undefined });
    expect((await effective())?.id).toBe(corrected.id);
  });

  it('annuls only the last live version, and once (CA11)', async () => {
    const entityId = await newEntity();
    const first = versionOf(entityId, '01', '2023-01-15');
    const last = versionOf(entityId, '02', '2024-09-09');
    await templates.save(first);
    await templates.save(last);

    expect(await templates.saveAnnulment(annulmentOf(first))).toBe(false);
    expect(
      (
        await Promise.all([
          templates.saveAnnulment(annulmentOf(last)),
          templates.saveAnnulment(annulmentOf(last)),
        ])
      ).sort(),
    ).toEqual([false, true]);
    expect(await templates.saveAnnulment(annulmentOf(first))).toBe(true);
  });

  it('lets only one of two registrations of the same version in (CA11)', async () => {
    const entityId = await newEntity();

    const saved = await Promise.all([
      templates.save(versionOf(entityId, '02', '2024-09-09')),
      templates.save(versionOf(entityId, '02', '2024-09-09')),
    ]);

    expect(saved.filter((s) => s.ok)).toHaveLength(1);
    expect(await countOf(entityId)).toBe(1);
  });

  it('neither lists, finds nor annuls the versions of another entity (CA3)', async () => {
    const entityA = await newEntity();
    const entityB = await newEntity();
    const version = versionOf(entityA, '02', '2024-09-09');
    await templates.save(version);

    expect(await templates.list(entityB)).toEqual([]);
    expect(await templates.find(entityB, version.id)).toBeNull();
    expect(await templates.saveAnnulment({ ...annulmentOf(version), entityId: entityB })).toBe(
      false,
    );
    await templates.saveAnnulment(annulmentOf(version));
    const unfiltered = await withEntityContext(db, entityB, (tx) =>
      tx.execute(sql`select count(*)::int as n from form_template_annulments`, 'objects'),
    );
    expect(unfiltered).toEqual([{ n: 0 }]);
  });

  it('reads a version registered by command, without file nor signature', async () => {
    const entityId = await newEntity();
    const id = newId();
    await owner.query(
      `insert into form_template_versions
         (id, entity_id, code, form_version, title, effective_from, schema,
          design_object_key, design_sha256, design_size_bytes)
       values ($1, $2, 'FO-EM-05', '01', 'Informe', '2023-01-15', $3, 'k', 's', 1)`,
      [id, entityId, JSON.stringify({ fields })],
    );

    expect(await templates.list(entityId)).toEqual([
      {
        id,
        entityId,
        code: 'FO-EM-05',
        formVersion: '01',
        title: 'Informe',
        effectiveFrom: '2023-01-15',
        schema: { fields },
        design: { objectKey: 'k', sha256: 's', sizeBytes: 1 },
      },
    ]);
  });

  it('keeps the annulments append-only, for the app and for the owner', async () => {
    const entityId = await newEntity();
    const version = versionOf(entityId, '02', '2024-09-09');
    await templates.save(version);
    await templates.saveAnnulment(annulmentOf(version));

    for (const statement of [
      `update form_template_annulments set note = 'x'`,
      'delete from form_template_annulments',
      'truncate form_template_annulments',
    ]) {
      await expect(
        withEntityContext(db, entityId, (tx) => tx.execute(sql.raw(statement))),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      await expect(ownerQueryWithoutLockWaits(owner, statement)).rejects.toMatchObject({
        code: '2F003',
      });
    }
  });

  describe('form_template_versions is append-only', () => {
    it.each([
      [
        'UPDATE',
        (id: string) => sql`update form_template_versions set title = 'x' where id = ${id}`,
      ],
      ['DELETE', (id: string) => sql`delete from form_template_versions where id = ${id}`],
      ['TRUNCATE', () => sql`truncate form_template_versions cascade`],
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
      ['TRUNCATE', 'truncate form_template_versions cascade'],
    ])('rejects %s from the owner through the trigger (2F003)', async (_c, statement) => {
      const entityId = await newEntity();
      const version = versionOf(entityId, '02', '2024-09-09');
      await templates.save(version);

      await expect(
        owner.query(statement, statement.includes('$1') ? [version.id] : []),
      ).rejects.toMatchObject({
        code: '2F003',
        message: expect.stringContaining('is append-only') as unknown,
      });
      expect(await countOf(entityId)).toBe(1);
    });
  });
});
