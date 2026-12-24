import { describe, expect, it } from 'vitest';
import { getEffectiveFormTemplateVersion } from './get-effective-form-template-version.ts';
import { createFormTemplateFixture } from './testing/form-template-fixture.ts';

async function setup() {
  const { deps, planted, entityId, head, otherHead } = await createFormTemplateFixture();
  await planted({ formVersion: '01', effectiveFrom: '2023-01-15' });
  await planted({ formVersion: '02', effectiveFrom: '2024-09-09' });
  const effectiveOn = (input: { entityId?: string; code?: string; on: string }) =>
    getEffectiveFormTemplateVersion(deps, { entityId, code: 'FO-EM-05', ...input });
  return { effectiveOn, head, otherEntityId: otherHead.entityId };
}

describe('getEffectiveFormTemplateVersion', () => {
  it.each([
    ['before the first version', '2023-01-14', null],
    ['on the day the first takes effect', '2023-01-15', '01'],
    ['between both', '2024-09-08', '01'],
    ['on the day the second takes effect', '2024-09-09', '02'],
    ['after both', '2027-01-01', '02'],
  ])(
    'answers %s with the version of greatest effective date on or before it',
    async (_c, on, v) => {
      const { effectiveOn } = await setup();

      const version = await effectiveOn({ on });

      expect(version?.formVersion ?? null).toBe(v);
    },
  );

  it('returns the view of the version without the design bytes', async () => {
    const { effectiveOn, head } = await setup();
    const { entityId } = head;

    const version = await effectiveOn({ on: '2025-01-01' });

    expect(version).toEqual({
      id: expect.any(String) as unknown,
      entityId,
      code: 'FO-EM-05',
      formVersion: '02',
      title: 'Informe de auditoría',
      effectiveFrom: '2024-09-09',
      schema: {
        fields: [
          { name: 'auditTitle', kind: 'text' },
          { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
        ],
      },
      design: {
        objectKey: `entities/${entityId}/form-templates/${version?.id ?? ''}.docx`,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
        sizeBytes: 10,
      },
      sourceFile: 'FO-EM-05.docx',
      registeredBy: head.displayName,
      registeredByUserId: head.userId,
    });
  });

  it('finds nothing for another entity or another code', async () => {
    const { effectiveOn, otherEntityId } = await setup();

    expect(await effectiveOn({ entityId: otherEntityId, on: '2025-01-01' })).toBeNull();
    expect(await effectiveOn({ code: 'FO-EM-04', on: '2025-01-01' })).toBeNull();
  });
});
