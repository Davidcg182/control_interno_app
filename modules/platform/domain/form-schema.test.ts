import { describe, expect, it } from 'vitest';
import { compareFormSchemas, type FormField, FormSchema } from './form-schema.ts';

const text = (name: string): FormField => ({ name, kind: 'text' });
const list = (name: string, fields: FormField[]): FormField => ({ name, kind: 'list', fields });

describe('FormSchema.create', () => {
  it('accepts a three-level schema with every kind of field', () => {
    const fields: FormField[] = [
      { name: 'auditTitle', kind: 'text', label: 'Título' },
      { name: 'hasScope', kind: 'condition' },
      list('findings', [
        text('title'),
        { name: 'photos', kind: 'photos' },
        list('causes', [text('description')]),
      ]),
    ];

    const schema = FormSchema.create({ fields });

    expect(schema).toEqual({ ok: true, value: expect.any(FormSchema) as unknown });
    if (schema.ok) expect(schema.value.fields).toEqual(fields);
  });

  it.each([
    ['a name with an uppercase start', [text('Title')]],
    ['a name with a dash', [text('audit-title')]],
    ['a name with an accent', [text('título')]],
    ['an empty name', [text('')]],
    ['a bad name inside a list', [list('findings', [text('1st')])]],
  ])('rejects %s as invalid_field_name', (_case, fields) => {
    expect(FormSchema.create({ fields })).toEqual({ ok: false, error: 'invalid_field_name' });
  });

  it('rejects a name repeated in the same level, also inside a list', () => {
    expect(FormSchema.create({ fields: [text('title'), text('title')] })).toEqual({
      ok: false,
      error: 'duplicate_field_name',
    });
    expect(
      FormSchema.create({ fields: [list('findings', [text('title'), text('title')])] }),
    ).toEqual({ ok: false, error: 'duplicate_field_name' });
  });

  it('allows the same name in different levels', () => {
    const schema = FormSchema.create({
      fields: [text('title'), list('findings', [text('title')])],
    });

    expect(schema.ok).toBe(true);
  });

  it('rejects a list without fields', () => {
    expect(FormSchema.create({ fields: [list('findings', [])] })).toEqual({
      ok: false,
      error: 'empty_list',
    });
    expect(FormSchema.create({ fields: [{ name: 'findings', kind: 'list' }] })).toEqual({
      ok: false,
      error: 'empty_list',
    });
  });

  it.each(['text', 'condition', 'photos'] as const)('rejects fields inside a %s', (kind) => {
    expect(FormSchema.create({ fields: [{ name: 'x', kind, fields: [text('y')] }] })).toEqual({
      ok: false,
      error: 'fields_outside_list',
    });
  });

  it('rejects a schema deeper than three levels', () => {
    const fourLevels = [list('a', [list('b', [list('c', [text('d')])])])];

    expect(FormSchema.create({ fields: fourLevels })).toEqual({ ok: false, error: 'too_deep' });
  });

  it('rejects more than 300 fields counted across every level', () => {
    const atLimit = [
      ...Array.from({ length: 249 }, (_, i) => text(`f${String(i)}`)),
      list(
        'rows',
        Array.from({ length: 50 }, (_, i) => text(`c${String(i)}`)),
      ),
    ];
    const overLimit = [...atLimit, text('extra')];

    expect(FormSchema.create({ fields: atLimit }).ok).toBe(true);
    expect(FormSchema.create({ fields: overLimit })).toEqual({
      ok: false,
      error: 'too_many_fields',
    });
  });
});

describe('compareFormSchemas', () => {
  it('finds nothing in two equal schemas, whatever their order', () => {
    const fields = [text('title'), list('findings', [text('cause'), text('effect')])];

    expect(
      compareFormSchemas(fields, [
        list('findings', [text('effect'), text('cause')]),
        text('title'),
      ]),
    ).toEqual({ added: [], removed: [], changed: [] });
  });

  it('gives what was added, removed and changed of kind, with its path', () => {
    const before = [
      text('title'),
      text('scope'),
      list('findings', [text('cause'), text('effect')]),
      list('annexes', [text('name')]),
    ];
    const after: FormField[] = [
      text('title'),
      { name: 'scope', kind: 'condition' },
      list('findings', [text('cause'), { name: 'photos', kind: 'photos' }]),
      list('team', [text('name')]),
    ];

    expect(compareFormSchemas(before, after)).toEqual({
      added: ['findings.photos', 'team'],
      removed: ['findings.effect', 'annexes'],
      changed: [{ path: 'scope', from: 'text', to: 'condition' }],
    });
  });

  it('gives a list that stops repeating as one change, without its fields', () => {
    expect(
      compareFormSchemas(
        [list('findings', [text('cause')])],
        [{ name: 'findings', kind: 'condition' }],
      ),
    ).toEqual({
      added: [],
      removed: [],
      changed: [{ path: 'findings', from: 'list', to: 'condition' }],
    });
  });
});
