import { describeAuditFormsContract } from '@app/audits/application/testing';
import { runtimeDatabase } from '@app/database/testing';
import { documentXmlOf, makeDocx } from '@app/documents/testing';
import { newId } from '@app/kernel/id';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll } from 'vitest';
import { auditFormsOf, composeFormTemplates, composePlatform, noMail } from './composition-root.ts';

const { db, close } = runtimeDatabase();
const platform = composePlatform(db, noMail);
const forms = composeFormTemplates(db, platform, testObjectStorage(), {
  convert: () => Promise.reject(new Error('These tests ask for no PDF')),
});
afterAll(close);

async function plantHead() {
  const entity = await platform.provisionEntity({ name: 'Alcaldía' });
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const roleId = (await platform.roleIdByName({ entityId, name: 'Jefe de Control' })) ?? '';
  const identity = { issuer: 'https://idp.test', subject: newId() };
  await platform.registerUser({ entityId, displayName: 'Jefa', ...identity, roleId });
  const actor = await platform.resolveActor(identity);
  if (!actor.ok) throw new Error(actor.error);
  return actor.value;
}

describeAuditFormsContract('composition root adapter', async () => {
  const head = await plantHead();
  return {
    forms: auditFormsOf(forms),
    entityId: head.entityId,
    otherEntityId: (await plantHead()).entityId,
    plantVersion: async ({ signatureFields = [], ...version }) => {
      const registered = await forms.registerFormTemplateVersion({
        actor: head,
        versionId: newId(),
        code: 'FO-EM-03',
        title: 'Plan de auditoría',
        sourceFile: 'FO-EM-03.docx',
        design: makeDocx(['Alcance: {scope}', ...signatureFields.map((f) => `{@${f}}`)]),
        ...version,
      });
      if (!registered.ok) throw new Error(registered.error);
      return registered.value.versionId;
    },
    annulVersion: async (versionId) => {
      const annulled = await forms.annulFormTemplateVersion({
        actor: head,
        versionId,
        note: 'Archivo equivocado',
      });
      if (!annulled.ok) throw new Error(annulled.error);
    },
    signaturesIn: (document) => documentXmlOf(document).match(/r:embed=/g)?.length ?? 0,
    textOf: (document) => documentXmlOf(document).replaceAll('&amp;', '&'),
  };
});
