import { newId } from '@app/kernel/id';
import { describeAuditFormsContract } from './testing/audit-forms-contract.ts';
import { createInMemoryAuditForms } from './testing/in-memory-audit-forms.ts';

describeAuditFormsContract('in-memory fake', () => {
  const entityId = newId();
  const fake = createInMemoryAuditForms(() => '2026-12-31');
  return {
    forms: fake.forms,
    entityId,
    otherEntityId: newId(),
    plantVersion: (version) =>
      Promise.resolve(
        fake.plantVersion({ entityId, code: 'FO-EM-03', signatureFields: [], ...version }),
      ),
    annulVersion: (versionId) => {
      fake.annulVersion(versionId);
      return Promise.resolve();
    },
    textOf: (document) => new TextDecoder().decode(document),
    signaturesIn: (document) =>
      (JSON.parse(new TextDecoder().decode(document)) as { signatures?: string[] }).signatures
        ?.length ?? 0,
  };
});
