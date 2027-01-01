import { describe, expect, it } from 'vitest';
import type { AuditForms } from '../ports.ts';

export interface AuditFormsContractSetup {
  forms: AuditForms;
  // Two entities without any version yet.
  entityId: string;
  otherEntityId: string;
  // Registers a version of the FO-EM-03 in the first entity, which shows the scope and has these
  // boxes to sign, none unless told otherwise.
  plantVersion: (version: {
    formVersion: string;
    effectiveFrom: string;
    signatureFields?: string[];
  }) => Promise<string>;
  annulVersion: (versionId: string) => Promise<void>;
  textOf: (document: Uint8Array) => string;
  // How many signatures were drawn in a .docx.
  signaturesIn: (document: Uint8Array) => number;
}

// Consumer side of the platform forms: runs against the fake and against the adapter the
// composition root wires, so both keep the promises the plan download relies on.
export function describeAuditFormsContract(
  name: string,
  setup: () => AuditFormsContractSetup | Promise<AuditFormsContractSetup>,
): void {
  const code = 'FO-EM-03';
  const boxes = ['leadAuditorSignature', 'processOwnerSignature'];
  const provisional = { source: 'provisional', signatureFields: boxes };
  const requestOf = (entityId: string, pinnedVersionId: string | null = null) => ({
    entityId,
    code,
    pinnedVersionId,
    createdOn: '2026-06-01',
  });

  describe(`AuditForms contract (${name})`, { timeout: 60_000 }, () => {
    it('gives the provisional design to an entity without a version (CA5)', async () => {
      const { forms, entityId, textOf } = await setup();
      const request = requestOf(entityId);

      expect(await forms.describe(request)).toEqual(provisional);
      const rendered = await forms.render({
        ...request,
        values: { scope: 'Contratos & convenios' },
        output: 'docx',
      });

      if (!rendered.ok) throw new Error(rendered.error);
      expect(rendered.value.form).toEqual(provisional);
      expect(textOf(rendered.value.bytes)).toContain('Contratos & convenios');
    });

    it('gives the version in force when the audit was created, and keeps the pinned one (CA3, CA4)', async () => {
      const { forms, entityId, plantVersion, textOf } = await setup();
      const first = await plantVersion({ formVersion: '01', effectiveFrom: '2026-01-01' });
      const second = await plantVersion({ formVersion: '02', effectiveFrom: '2026-05-01' });

      expect(await forms.describe(requestOf(entityId))).toEqual({
        source: 'official',
        versionId: second,
        formVersion: '02',
        signatureFields: [],
      });
      const rendered = await forms.render({
        ...requestOf(entityId, first),
        values: { scope: 'Contratos de 2026' },
        output: 'docx',
      });

      if (!rendered.ok) throw new Error(rendered.error);
      expect(rendered.value.form).toEqual({
        source: 'official',
        versionId: first,
        formVersion: '01',
        signatureFields: [],
      });
      expect(textOf(rendered.value.bytes)).toContain('Contratos de 2026');
    });

    it('says which boxes a version has to sign, and draws only in those (F1-08, CA4)', async () => {
      const { forms, entityId, plantVersion, signaturesIn } = await setup();
      const line: [number, number][] = [
        [10, 10],
        [500, 150],
      ];
      await plantVersion({
        formVersion: '01',
        effectiveFrom: '2026-01-01',
        signatureFields: ['leadAuditorSignature'],
      });
      const drawn = async (signatures: Record<string, [number, number][][]>) => {
        const rendered = await forms.render({
          ...requestOf(entityId),
          values: { scope: 'x' },
          signatures,
          output: 'docx',
        });
        if (!rendered.ok) throw new Error(rendered.error);
        expect(rendered.value.form.signatureFields).toEqual(['leadAuditorSignature']);
        return signaturesIn(rendered.value.bytes);
      };

      expect(await forms.describe(requestOf(entityId))).toMatchObject({
        signatureFields: ['leadAuditorSignature'],
      });
      expect(await drawn({})).toBe(0);
      expect(await drawn({ leadAuditorSignature: [line] })).toBe(1);
      expect(await drawn({ leadAuditorSignature: [line], processOwnerSignature: [line] })).toBe(1);
    });

    it('leaves an annulled pinned version (CA4)', async () => {
      const { forms, entityId, plantVersion, annulVersion } = await setup();
      const pinned = await plantVersion({ formVersion: '01', effectiveFrom: '2026-01-01' });
      await annulVersion(pinned);

      expect(await forms.describe(requestOf(entityId, pinned))).toEqual(provisional);
    });

    it('never gives a version of another entity (CA7)', async () => {
      const { forms, otherEntityId, plantVersion } = await setup();
      const pinned = await plantVersion({ formVersion: '01', effectiveFrom: '2026-01-01' });

      expect(await forms.describe(requestOf(otherEntityId, pinned))).toEqual(provisional);
    });
  });
}
