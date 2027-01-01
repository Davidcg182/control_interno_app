import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { annulFormTemplateVersion } from './annul-form-template-version.ts';
import { describeForm, type DescribeFormInput } from './describe-form.ts';
import type { FormValues } from './ports.ts';
import { renderForm, type RenderFormInput } from './render-form.ts';
import { createFormTemplateFixture } from './testing/form-template-fixture.ts';
import { baseDesignOf, testFormTags } from './testing/in-memory-form-templates.ts';

const code = 'FO-EM-03';
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encoded = (content: string) => new TextEncoder().encode(content);

// Today is 2026-06-15; the audit was created on 2026-03-01 unless a test says otherwise.
async function setup() {
  const fixture = await createFormTemplateFixture();
  const { deps, templates, entityId, head } = fixture;
  templates.designHasTags(testFormTags);
  const audit = { entityId, code, pinnedVersionId: null, createdOn: '2026-03-01' };
  const plant = (formVersion: string, effectiveFrom: string) =>
    fixture.planted({
      code,
      formVersion,
      effectiveFrom,
      design: encoded(`design ${formVersion}`),
    });
  return {
    ...fixture,
    plant,
    annul: (versionId: string) =>
      annulFormTemplateVersion(deps, { actor: head, versionId, note: 'Error' }),
    // The version chosen, as both use cases see it.
    chosen: async (overrides: Partial<DescribeFormInput> = {}) => {
      const described = await describeForm(deps, { ...audit, ...overrides });
      const rendered = await renderForm(deps, {
        ...audit,
        ...overrides,
        values: {},
        output: 'docx',
      });
      if (!described.ok || !rendered.ok) throw new Error('No form');
      expect(rendered.value.form).toEqual(described.value);
      return described.value.source === 'official' ? described.value.formVersion : 'base';
    },
    render: (overrides: Partial<RenderFormInput> = {}) =>
      renderForm(deps, { ...audit, values: {}, output: 'docx', ...overrides }),
  };
}

describe('which version a document uses (CA3)', () => {
  it('is the pinned one while it lives, whatever came after (CA4)', async () => {
    const { plant, chosen } = await setup();
    const pinnedVersionId = await plant('01', '2025-01-01');
    await plant('02', '2026-02-01');

    expect(await chosen({ pinnedVersionId })).toBe('01');
  });

  it('without a pinned one, is the one in force the day the audit was created', async () => {
    const { plant, chosen } = await setup();
    await plant('01', '2025-01-01');
    await plant('02', '2026-03-01');
    await plant('03', '2026-03-02');

    expect(await chosen()).toBe('02');
  });

  it('is the one in force today when none was in force then', async () => {
    const { plant, chosen } = await setup();
    await plant('01', '2026-05-01');
    await plant('02', '2026-06-15');
    await plant('03', '2026-06-16');

    expect(await chosen()).toBe('02');
  });

  it('is the base when the only version is still scheduled (CA5)', async () => {
    const { plant, chosen } = await setup();
    await plant('01', '2026-06-16');

    expect(await chosen()).toBe('base');
  });

  it('leaves an annulled pinned one for the next in the order (CA4)', async () => {
    const { plant, annul, chosen } = await setup();
    const first = await plant('01', '2025-01-01');
    const pinnedVersionId = await plant('02', '2026-02-01');
    await annul(pinnedVersionId);

    expect(await chosen({ pinnedVersionId })).toBe('01');

    await annul(first);
    expect(await chosen({ pinnedVersionId })).toBe('base');
  });

  it('never is one of another entity', async () => {
    const { plant, chosen, otherHead } = await setup();
    const pinnedVersionId = await plant('01', '2025-01-01');

    expect(await chosen({ entityId: otherHead.entityId, pinnedVersionId })).toBe('base');
  });

  it('refuses a form the app does not fill', async () => {
    const { deps, entityId, render } = await setup();
    const unknown = { ok: false, error: 'unknown_form' };

    expect(
      await describeForm(deps, {
        entityId,
        code: 'FO-EM-05',
        pinnedVersionId: null,
        createdOn: '2026-03-01',
      }),
    ).toEqual(unknown);
    expect(await render({ code: 'FO-EM-05' })).toEqual(unknown);
  });
});

describe('renderForm', () => {
  it('fills the official design and says which version it was', async () => {
    const { plant, render } = await setup();
    const versionId = await plant('02', '2025-01-01');

    const rendered = await render();

    expect(rendered).toMatchObject({
      ok: true,
      value: { form: { source: 'official', versionId, formVersion: '02' } },
    });
    expect(rendered.ok && text(rendered.value.bytes)).toBe('docx(design 02)');
  });

  it('fills the base design when there is no official one (CA5)', async () => {
    const { render } = await setup();

    const rendered = await render();

    expect(rendered).toMatchObject({ ok: true, value: { form: { source: 'provisional' } } });
    expect(rendered.ok && text(rendered.value.bytes)).toBe(`docx(${text(baseDesignOf(code))})`);
  });

  it('makes the PDF from the same filled document (CA2)', async () => {
    const { plant, render } = await setup();
    await plant('02', '2025-01-01');

    const rendered = await render({ output: 'pdf' });

    expect(rendered.ok && text(rendered.value.bytes)).toBe('pdf(docx(design 02))');
  });

  it('gives every field at every level, or an empty one would take the value above', async () => {
    const { render, templates } = await setup();
    const values: FormValues = { place: 'Alcaldía', agenda: [{ activity: 'Apertura' }] };

    await render({ values });

    expect(templates.store.filled[0]?.values).toEqual({
      objective: '',
      place: 'Alcaldía',
      urgent: false,
      signature: '',
      agenda: [{ activity: 'Apertura', place: '' }],
    });
  });

  describe('the signatures (F1-08, CA4)', () => {
    const line = [
      [
        [0, 0],
        [500, 150],
      ],
    ] as const;

    it('go only to the boxes of the design, and never as values', async () => {
      const { render, templates } = await setup();

      const rendered = await render({
        values: { signature: '<w:p/>' },
        signatures: { signature: line, objective: line, other: line },
      });

      expect(rendered).toMatchObject({ value: { form: { signatureFields: ['signature'] } } });
      expect(templates.store.filled[0]?.signatures).toEqual({ signature: line });
      expect(templates.store.filled[0]?.values).toMatchObject({ signature: '', objective: '' });
    });

    it('have no box in a version that left it out', async () => {
      const { plant, render, templates } = await setup();
      templates.designHasTags(testFormTags.filter((tag) => tag.name !== 'signature'));
      await plant('02', '2025-01-01');

      const rendered = await render({ signatures: { signature: line } });

      expect(rendered).toMatchObject({ value: { form: { signatureFields: [] } } });
      expect(templates.store.filled[0]?.signatures).toEqual({});
    });
  });

  // Registered before the app had a catalogue, when nobody compared its tags.
  it('gives an old version the kind of value its own tags expect', async () => {
    const { plant, render, templates } = await setup();
    templates.designHasTags([
      { name: 'agenda', kind: 'value', children: [] },
      { name: 'objective', kind: 'raw_xml', children: [] },
      { name: 'place', kind: 'section', children: [{ name: 'x', kind: 'value', children: [] }] },
      { name: 'other', kind: 'value', children: [] },
    ]);
    templates.definitions.list = () => [];
    await plant('01', '2025-01-01');
    templates.definitions.list = () => [
      { code, title: 'Plan', fields: [{ name: 'objective', kind: 'text' }] },
    ];

    await render({
      values: { agenda: [{ activity: 'Apertura' }], objective: '<w:p/>', place: 'Alcaldía' },
    });

    expect(templates.store.filled[0]?.values).toEqual({
      agenda: '',
      objective: '',
      place: [],
      other: '',
    });
  });

  it('fails closed when the stored design is not the one that was registered', async () => {
    const { plant, render, templates } = await setup();
    await plant('02', '2025-01-01');
    for (const key of templates.store.objects.keys()) {
      templates.store.objects.set(key, encoded('another design'));
    }

    await expect(render()).rejects.toThrow('not the registered one');
    expect(templates.store.filled).toEqual([]);
  });

  it.each([
    ['busy', 'renderer_busy'],
    ['failed', 'render_failed'],
  ] as const)('answers %s of the renderer as %s', async (failure, error) => {
    const { render, templates } = await setup();
    templates.rendererAnswers(failure);

    expect(await render()).toEqual({ ok: false, error });
  });

  it('answers pdf_unavailable without the converter, and the Word still comes out (CA2)', async () => {
    const { render, templates } = await setup();
    templates.pdfIsDown();

    expect(await render({ output: 'pdf' })).toEqual({ ok: false, error: 'pdf_unavailable' });
    expect((await render({ output: 'docx' })).ok).toBe(true);
  });

  it('takes a pinned version that no longer exists as none', async () => {
    const { chosen } = await setup();

    expect(await chosen({ pinnedVersionId: newId() })).toBe('base');
  });
});
