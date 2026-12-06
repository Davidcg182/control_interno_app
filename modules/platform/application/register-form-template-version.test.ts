import { describe, expect, it } from 'vitest';
import type { DesignTag } from '../domain/form-design.ts';
import type { FormField } from '../domain/form-schema.ts';
import { registerFormTemplateVersion } from './register-form-template-version.ts';
import { createInMemoryFormTemplates, sha256Of } from './testing/in-memory-form-templates.ts';

const entityId = '0190f3c1-0000-7000-8000-00000000000a';
const fields: FormField[] = [
  { name: 'auditTitle', kind: 'text' },
  { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
];
const matchingTags: DesignTag[] = [
  { name: 'auditTitle', kind: 'value', children: [] },
  { name: 'findings', kind: 'section', children: [{ name: 'title', kind: 'value', children: [] }] },
];
const design = new TextEncoder().encode('docx bytes');

const input = (overrides: Partial<Parameters<typeof registerFormTemplateVersion>[1]> = {}) => ({
  entityId,
  code: 'FO-EM-05',
  formVersion: '02',
  title: '  Informe de auditoría  ',
  effectiveFrom: '2024-09-09',
  schema: { fields },
  design,
  ...overrides,
});

function setup() {
  const templates = createInMemoryFormTemplates();
  templates.designHasTags(matchingTags);
  const deps = {
    templates: templates.repository,
    designs: templates.designs,
    inspector: templates.inspector,
  };
  return { templates, register: (i = input()) => registerFormTemplateVersion(deps, i) };
}

describe('registerFormTemplateVersion', () => {
  it('stores the design under a key prefixed by the entity and records the version with its hash', async () => {
    const { templates, register } = setup();

    const result = await register();

    if (!result.ok) throw new Error(result.error);
    const { versionId, objectKey, sha256, sizeBytes } = result.value;
    expect(objectKey).toBe(`entities/${entityId}/form-templates/${versionId}.docx`);
    expect(sha256).toBe(sha256Of(design));
    expect(sizeBytes).toBe(design.byteLength);
    expect(sha256Of(templates.store.objects.get(objectKey) ?? new Uint8Array())).toBe(sha256);
    expect(templates.store.versions).toMatchObject([
      {
        id: versionId,
        entityId,
        code: 'FO-EM-05',
        formVersion: '02',
        title: 'Informe de auditoría',
        effectiveFrom: '2024-09-09',
        schema: { fields },
        design: { objectKey, sha256, sizeBytes },
      },
    ]);
  });

  it('rejects a design that does not match the schema with every mismatch, storing nothing', async () => {
    const { templates, register } = setup();
    templates.designHasTags([
      { name: 'auditTitle', kind: 'raw_xml', children: [] },
      { name: 'signature', kind: 'value', children: [] },
    ]);

    const result = await register();

    expect(result).toEqual({
      ok: false,
      error: 'design_mismatch',
      mismatches: [
        { type: 'kind_mismatch', path: 'auditTitle', expected: 'text', found: 'raw_xml' },
        { type: 'unknown_tag', path: 'signature' },
        { type: 'unused_field', path: 'findings' },
      ],
    });
    expect(templates.store.objects.size).toBe(0);
    expect(templates.store.versions).toEqual([]);
  });

  it('rejects an invalid schema before inspecting the design', async () => {
    const { templates, register } = setup();

    const result = await register(input({ schema: { fields: [{ name: 'Bad', kind: 'text' }] } }));

    expect(result).toEqual({ ok: false, error: 'invalid_field_name' });
    expect(templates.store.inspected).toEqual([]);
    expect(templates.store.versions).toEqual([]);
  });

  it.each([
    { ok: false, error: 'not_a_docx' },
    { ok: false, error: 'macro_enabled' },
    { ok: false, error: 'too_large' },
    {
      ok: false,
      error: 'invalid_template_syntax',
      issues: [{ id: 'unclosed_tag', tag: 'findings' }],
    },
  ] as const)('passes on the inspector rejection $error, storing nothing', async (rejection) => {
    const { templates, register } = setup();
    templates.designIsRejected(rejection);

    const result = await register();

    expect(result).toEqual(rejection);
    expect(templates.store.objects.size).toBe(0);
    expect(templates.store.versions).toEqual([]);
  });

  it.each([
    ['invalid_code', { code: 'fo-em-05' }],
    ['invalid_form_version', { formVersion: 'v 02' }],
    ['invalid_title', { title: ' ab ' }],
    ['invalid_effective_date', { effectiveFrom: '2024-02-30' }],
  ] as const)('rejects %s, storing nothing', async (error, overrides) => {
    const { templates, register } = setup();

    const result = await register(input(overrides));

    expect(result).toEqual({ ok: false, error });
    expect(templates.store.objects.size).toBe(0);
    expect(templates.store.versions).toEqual([]);
  });

  it('rejects the same official version or the same effective date of a code as duplicates', async () => {
    const { templates, register } = setup();
    await register();

    const sameVersion = await register(input({ effectiveFrom: '2025-01-01' }));
    const sameDate = await register(input({ formVersion: '03' }));
    const otherCode = await register(input({ code: 'FO-EM-04' }));

    expect(sameVersion).toEqual({ ok: false, error: 'duplicate_version' });
    expect(sameDate).toEqual({ ok: false, error: 'duplicate_effective_date' });
    expect(otherCode.ok).toBe(true);
    expect(templates.store.versions.map((v) => v.code)).toEqual(['FO-EM-05', 'FO-EM-04']);
  });

  it('fails closed when the storage fails: the error comes out and no version is recorded', async () => {
    const { templates, register } = setup();
    templates.storageFails(new Error('The operation was aborted due to timeout'));

    await expect(register()).rejects.toThrow('timeout');
    expect(templates.store.versions).toEqual([]);
  });

  it('completes a retry with the same version id without a second version', async () => {
    const { templates, register } = setup();
    const versionId = '0190f3c1-0000-7000-8000-0000000000f1';

    const first = await register(input({ versionId }));
    const retry = await register(input({ versionId }));

    expect(first).toEqual(retry);
    expect(templates.store.versions.map((v) => v.id)).toEqual([versionId]);
    expect(templates.store.objects.size).toBe(1);
  });
});
