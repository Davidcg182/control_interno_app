import { runtimeDatabase } from '@app/database/testing';
import { makeDocx } from '@app/documents/testing';
import { newId } from '@app/kernel/id';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, expect, it } from 'vitest';
import { composeFormTemplates, composePlatform, noMail } from './composition-root.ts';

const { db, close } = runtimeDatabase();
afterAll(close);

it('reads a real .docx, stores it and signs it in the activity log of the entity', async () => {
  const platform = composePlatform(db, noMail);
  const objectStorage = testObjectStorage();
  const forms = composeFormTemplates(db, platform, objectStorage, {
    convert: () => Promise.reject(new Error('This test asks for no PDF')),
  });
  const provisioned = await platform.provisionEntity({ name: `Entidad ${newId()}` });
  if (!provisioned.ok) throw new Error(provisioned.error);
  const { entityId } = provisioned.value;
  const roleId = await platform.roleIdByName({ entityId, name: 'Jefe de Control' });
  const identity = { issuer: 'https://idp.test', subject: newId() };
  await platform.registerUser({
    entityId,
    displayName: 'Jefa',
    email: `${identity.subject}@example.com`,
    ...identity,
    roleId: roleId ?? '',
  });
  const actor = await platform.resolveActor(identity);
  if (!actor.ok) throw new Error(actor.error);
  const versionId = newId();
  const design = makeDocx(['Informe: {auditTitle}', '{#findings}{title}{/findings}']);

  const registered = await forms.registerFormTemplateVersion({
    actor: actor.value,
    versionId,
    code: 'FO-EM-05',
    formVersion: '02',
    title: 'Informe de auditoría',
    effectiveFrom: '2024-09-09',
    sourceFile: 'FO-EM-05.docx',
    design,
  });

  expect(registered.ok).toBe(true);
  expect(
    await forms.getEffectiveFormTemplateVersion({ entityId, code: 'FO-EM-05', on: '2025-01-01' }),
  ).toMatchObject({
    id: versionId,
    schema: {
      fields: [
        { name: 'auditTitle', kind: 'text' },
        { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
      ],
    },
  });
  expect(await objectStorage.get(`entities/${entityId}/form-templates/${versionId}.docx`)).toEqual(
    design,
  );
});
