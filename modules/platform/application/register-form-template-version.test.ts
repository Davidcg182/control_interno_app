import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { createFormTemplateFixture, design, designTags } from './testing/form-template-fixture.ts';
import { sha256Of, testFormTags } from './testing/in-memory-form-templates.ts';

type Fixture = Awaited<ReturnType<typeof createFormTemplateFixture>>;

const expectNothingStored = ({ templates, entries }: Fixture) => {
  expect(templates.store.objects.size).toBe(0);
  expect(templates.store.versions).toEqual([]);
  expect(entries()).toEqual([]);
};

describe('registerFormTemplateVersion', () => {
  it('stores the design and the fields it has, signed by the head of control', async () => {
    const { templates, register, entityId, head, entries } = await createFormTemplateFixture();
    const versionId = newId();

    const result = await register({ versionId, correlationId: 'corr-0001' });

    const objectKey = `entities/${entityId}/form-templates/${versionId}.docx`;
    expect(result).toEqual({
      ok: true,
      value: { versionId, code: 'FO-EM-05', formVersion: '02', effectiveFrom: '2024-09-09' },
    });
    expect(templates.store.objects.get(objectKey)).toEqual(design);
    expect(templates.store.versions).toMatchObject([
      {
        id: versionId,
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
        design: { objectKey, sha256: sha256Of(design), sizeBytes: design.byteLength },
        sourceFile: 'FO-EM-05.docx',
        registeredBy: head.displayName,
        registeredByUserId: head.userId,
      },
    ]);
    expect(entries()).toMatchObject([
      {
        id: versionId,
        entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'platform:form_template:registered',
        subject: { type: 'form_template_version', id: versionId },
        correlationId: 'corr-0001',
      },
    ]);
  });

  it('is only for who may register forms (CA1)', async () => {
    const fixture = await createFormTemplateFixture();

    for (const actor of fixture.withoutForms) {
      expect(await fixture.register({ actor })).toEqual({ ok: false, error: 'forbidden' });
    }
    expect(fixture.templates.store.inspected).toEqual([]);
    expectNothingStored(fixture);
  });

  it('takes as optional the sections it is told, or those of the previous version', async () => {
    const { templates, planted } = await createFormTemplateFixture();
    const kinds = () => templates.store.versions.at(-1)?.schema.fields.map((f) => [f.name, f.kind]);
    const optional = [
      ['auditTitle', 'text'],
      ['findings', 'condition'],
      ['title', 'text'],
    ];

    await planted({ optionalSections: ['findings'] });
    expect(kinds()).toEqual(optional);
    await planted({ formVersion: '03', effectiveFrom: '2025-01-01' });
    expect(kinds()).toEqual(optional);
    await planted({ formVersion: '04', effectiveFrom: '2025-02-01', optionalSections: [] });
    expect(kinds()?.[1]).toEqual(['findings', 'list']);
  });

  it('refuses a design whose tags cannot be fields, with every problem (CA5)', async () => {
    const fixture = await createFormTemplateFixture();
    fixture.templates.designHasTags([
      { name: 'Título', kind: 'value', children: [] },
      ...designTags,
      { name: 'findings', kind: 'value', children: [] },
    ]);

    expect(await fixture.register()).toEqual({
      ok: false,
      error: 'invalid_template',
      issues: [
        { type: 'invalid_field_name', path: 'Título' },
        { type: 'kind_conflict', path: 'findings' },
      ],
    });
    expectNothingStored(fixture);
  });

  it('refuses a form of the app with tags it does not know or of another kind (CA6)', async () => {
    const fixture = await createFormTemplateFixture();
    fixture.templates.designHasTags([
      { name: 'objetivo', kind: 'value', children: [] },
      { name: 'urgent', kind: 'value', children: [] },
      {
        name: 'agenda',
        kind: 'section',
        children: [{ name: 'hour', kind: 'value', children: [] }],
      },
    ]);

    expect(await fixture.register({ code: 'FO-EM-03' })).toEqual({
      ok: false,
      error: 'invalid_template',
      issues: [
        { type: 'unknown_field', path: 'agenda.hour' },
        { type: 'unknown_field', path: 'objetivo' },
        { type: 'wrong_kind', path: 'urgent' },
      ],
    });
    expectNothingStored(fixture);
  });

  it('accepts a form of the app that lacks some of its fields (CA6)', async () => {
    const { templates, register } = await createFormTemplateFixture();
    templates.designHasTags(testFormTags.slice(0, 1));

    expect((await register({ code: 'FO-EM-03' })).ok).toBe(true);
  });

  it.each([
    { ok: false, error: 'not_a_docx' },
    { ok: false, error: 'macro_enabled' },
    { ok: false, error: 'external_content' },
    { ok: false, error: 'too_large' },
    { ok: false, error: 'busy' },
    {
      ok: false,
      error: 'invalid_template_syntax',
      issues: [{ id: 'unclosed_tag', tag: 'findings' }],
    },
  ] as const)('passes on the inspector rejection $error, storing nothing', async (rejection) => {
    const fixture = await createFormTemplateFixture();
    fixture.templates.designIsRejected(rejection);

    expect(await fixture.register()).toEqual(rejection);
    expectNothingStored(fixture);
  });

  it.each([
    ['invalid_code', { code: 'fo-em-05' }],
    ['invalid_form_version', { formVersion: 'v 02' }],
    ['invalid_title', { title: ' ab ' }],
    ['invalid_effective_date', { effectiveFrom: '2024-02-30' }],
    ['invalid_source_file', { sourceFile: '  ' }],
    ['unsupported_file_extension', { sourceFile: 'FO-EM-05.docx.py' }],
    ['unsupported_file_extension', { sourceFile: 'FO-EM-05.doc' }],
    ['unsupported_file_extension', { sourceFile: 'docx' }],
  ] as const)('rejects %s before reading the file (%o)', async (error, overrides) => {
    const fixture = await createFormTemplateFixture();

    expect(await fixture.register(overrides)).toEqual({ ok: false, error });
    expect(fixture.templates.store.inspected).toEqual([]);
    expectNothingStored(fixture);
  });

  it('accepts the extension in capitals', async () => {
    const { register } = await createFormTemplateFixture();

    expect((await register({ sourceFile: 'FO-EM-05.DOCX' })).ok).toBe(true);
  });

  it('rejects a repeated version or date of a code without leaving its file behind', async () => {
    const { templates, register, planted } = await createFormTemplateFixture();
    await planted();

    expect(await register({ effectiveFrom: '2025-01-01' })).toEqual({
      ok: false,
      error: 'duplicate_version',
    });
    expect(await register({ formVersion: '03' })).toEqual({
      ok: false,
      error: 'duplicate_effective_date',
    });
    expect(templates.store.objects.size).toBe(1);
    expect((await register({ code: 'FO-EM-04' })).ok).toBe(true);
  });

  it('fails closed when the storage fails: the error comes out and no version is recorded', async () => {
    const { templates, register, entries } = await createFormTemplateFixture();
    templates.storageFails(new Error('The operation was aborted due to timeout'));

    await expect(register()).rejects.toThrow('timeout');
    expect(templates.store.versions).toEqual([]);
    expect(entries()).toEqual([]);
  });

  it('answers a retry with what it stored and completes the missing entry (CA11)', async () => {
    const { templates, register, entries, team } = await createFormTemplateFixture();
    const versionId = newId();

    const first = await register({ versionId });
    team.platform.store.activityEntries.length = 0;
    const retry = await register({ versionId });
    await register({ versionId });

    expect(retry).toEqual(first);
    expect(templates.store.versions).toHaveLength(1);
    expect(templates.store.inspected).toHaveLength(1);
    expect(entries().map((e) => e.id)).toEqual([versionId]);
  });
});
