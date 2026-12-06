import { describe, expect, it } from 'vitest';
import { getEffectiveFormTemplateVersion } from './get-effective-form-template-version.ts';
import { registerFormTemplateVersion } from './register-form-template-version.ts';
import { createInMemoryFormTemplates } from './testing/in-memory-form-templates.ts';

const entityId = '0190f3c1-0000-7000-8000-00000000000a';
const otherEntityId = '0190f3c1-0000-7000-8000-00000000000b';

async function setup() {
  const templates = createInMemoryFormTemplates();
  templates.designHasTags([{ name: 'auditTitle', kind: 'value', children: [] }]);
  const deps = {
    templates: templates.repository,
    designs: templates.designs,
    inspector: templates.inspector,
  };
  for (const [formVersion, effectiveFrom] of [
    ['01', '2023-01-15'],
    ['02', '2024-09-09'],
  ] as const) {
    const result = await registerFormTemplateVersion(deps, {
      entityId,
      code: 'FO-EM-05',
      formVersion,
      title: 'Informe de auditoría',
      effectiveFrom,
      schema: { fields: [{ name: 'auditTitle', kind: 'text' }] },
      design: new TextEncoder().encode(`design ${formVersion}`),
    });
    if (!result.ok) throw new Error(result.error);
  }
  return (input: { entityId?: string; code?: string; on: string }) =>
    getEffectiveFormTemplateVersion(
      { templates: templates.repository },
      { entityId, code: 'FO-EM-05', ...input },
    );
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
      const effective = await setup();

      const version = await effective({ on });

      expect(version?.formVersion ?? null).toBe(v);
    },
  );

  it('returns the view of the version without the design bytes', async () => {
    const effective = await setup();

    const version = await effective({ on: '2025-01-01' });

    expect(version).toEqual({
      id: expect.any(String) as unknown,
      entityId,
      code: 'FO-EM-05',
      formVersion: '02',
      title: 'Informe de auditoría',
      effectiveFrom: '2024-09-09',
      schema: { fields: [{ name: 'auditTitle', kind: 'text' }] },
      design: {
        objectKey: `entities/${entityId}/form-templates/${version?.id ?? ''}.docx`,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
        sizeBytes: 9,
      },
    });
  });

  it('finds nothing for another entity or another code', async () => {
    const effective = await setup();

    expect(await effective({ entityId: otherEntityId, on: '2025-01-01' })).toBeNull();
    expect(await effective({ code: 'FO-EM-04', on: '2025-01-01' })).toBeNull();
  });
});
