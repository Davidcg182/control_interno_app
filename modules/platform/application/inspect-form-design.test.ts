import { describe, expect, it } from 'vitest';
import { inspectFormDesign, type InspectFormDesignInput } from './inspect-form-design.ts';
import { createFormTemplateFixture, design, designTags } from './testing/form-template-fixture.ts';
import { testFormTags } from './testing/in-memory-form-templates.ts';

async function setup() {
  const fixture = await createFormTemplateFixture();
  return {
    ...fixture,
    inspect: (overrides: Partial<InspectFormDesignInput> = {}) =>
      inspectFormDesign(fixture.deps, {
        actor: fixture.head,
        code: 'FO-EM-05',
        sourceFile: 'FO-EM-05.docx',
        design,
        ...overrides,
      }),
  };
}

describe('inspectFormDesign', () => {
  it('gives the fields of a first version, with nothing to compare, and stores nothing (CA4)', async () => {
    const { inspect, templates, entries } = await setup();

    expect(await inspect()).toEqual({
      ok: true,
      value: {
        fields: [
          { name: 'auditTitle', kind: 'text', path: 'auditTitle', choosable: false },
          {
            name: 'findings',
            kind: 'list',
            path: 'findings',
            choosable: true,
            fields: [{ name: 'title', kind: 'text', path: 'findings.title', choosable: false }],
          },
        ],
        comparison: null,
        knownFields: null,
      },
    });
    expect(templates.store.objects.size).toBe(0);
    expect(templates.store.versions).toEqual([]);
    expect(entries()).toEqual([]);
  });

  it('gives what changes from the last live version, whose optional sections it keeps', async () => {
    const { inspect, planted, templates } = await setup();
    await planted({ optionalSections: ['findings'] });
    templates.designHasTags([
      ...designTags.slice(1),
      { name: 'signature', kind: 'value', children: [] },
    ]);

    expect(await inspect()).toMatchObject({
      ok: true,
      value: {
        comparison: {
          formVersion: '02',
          added: ['signature'],
          removed: ['auditTitle'],
          changed: [],
        },
      },
    });
    expect(await inspect({ optionalSections: [] })).toMatchObject({
      ok: true,
      value: {
        comparison: { changed: [{ path: 'findings', from: 'condition', to: 'list' }] },
      },
    });
  });

  it('is only for who may register forms (CA1)', async () => {
    const { inspect, withoutForms, templates } = await setup();

    for (const actor of withoutForms) {
      expect(await inspect({ actor })).toEqual({ ok: false, error: 'forbidden' });
    }
    expect(templates.store.inspected).toEqual([]);
  });

  it('refuses another extension or a malformed code before reading the file (CA13)', async () => {
    const { inspect, templates } = await setup();

    expect(await inspect({ sourceFile: 'informe.xlsx' })).toEqual({
      ok: false,
      error: 'unsupported_file_extension',
    });
    expect(await inspect({ code: 'x' })).toEqual({ ok: false, error: 'invalid_code' });
    expect(templates.store.inspected).toEqual([]);
  });

  it('says what to correct in the design', async () => {
    const { inspect, templates } = await setup();
    templates.designHasTags([]);

    expect(await inspect()).toEqual({
      ok: false,
      error: 'invalid_template',
      issues: [{ type: 'no_tags' }],
    });
  });

  it('finds nothing to say of a design with exactly the fields the app fills (CA6)', async () => {
    const { inspect, templates } = await setup();
    templates.designHasTags(testFormTags);

    expect(await inspect({ code: 'FO-EM-03' })).toMatchObject({
      ok: true,
      value: { knownFields: { unknown: [], mismatched: [], missing: [] } },
    });
  });

  it('says which tags the app does not know, which are of another kind and which are missing (CA6)', async () => {
    const { inspect, templates } = await setup();
    templates.designHasTags([
      { name: 'objetivo', kind: 'value', children: [] },
      { name: 'urgent', kind: 'value', children: [] },
      { name: 'signature', kind: 'raw_xml', children: [] },
      {
        name: 'agenda',
        kind: 'section',
        children: [
          { name: 'activity', kind: 'raw_xml', children: [] },
          { name: 'hour', kind: 'value', children: [] },
        ],
      },
    ]);

    expect(await inspect({ code: 'FO-EM-03' })).toMatchObject({
      ok: true,
      value: {
        knownFields: {
          unknown: ['agenda.hour', 'objetivo'],
          mismatched: [
            { path: 'urgent', expected: 'condition', found: 'text' },
            { path: 'agenda.activity', expected: 'text', found: 'photos' },
          ],
          missing: ['agenda.place', 'objective', 'place'],
        },
      },
    });
  });
});
