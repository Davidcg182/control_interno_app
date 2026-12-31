import { describe, expect, it } from 'vitest';
import { deriveFormSchema, type DesignTag, optionalSectionsOf } from './form-design.ts';

const value = (name: string): DesignTag => ({ name, kind: 'value', children: [] });
const rawXml = (name: string): DesignTag => ({ name, kind: 'raw_xml', children: [] });
const section = (name: string, children: DesignTag[] = []): DesignTag => ({
  name,
  kind: 'section',
  children,
});
const inverted = (name: string, children: DesignTag[] = []): DesignTag => ({
  name,
  kind: 'inverted_section',
  children,
});

const derive = (tags: DesignTag[], optionalSections: string[] = []) => {
  const derived = deriveFormSchema(tags, optionalSections);
  if (!derived.ok) throw new Error(JSON.stringify(derived.issues));
  return derived.value;
};
const issuesOf = (tags: DesignTag[], optionalSections: string[] = []) => {
  const derived = deriveFormSchema(tags, optionalSections);
  return derived.ok ? [] : derived.issues;
};

describe('deriveFormSchema', () => {
  it('gives a text, a photo field, an optional section and a list with its fields', () => {
    const tags = [
      value('auditTitle'),
      section('hasScope'),
      section('findings', [value('title'), rawXml('photos')]),
    ];

    const { schema, fields } = derive(tags);

    expect(schema.fields).toEqual([
      { name: 'auditTitle', kind: 'text' },
      { name: 'hasScope', kind: 'condition' },
      {
        name: 'findings',
        kind: 'list',
        fields: [
          { name: 'title', kind: 'text' },
          { name: 'photos', kind: 'photos' },
        ],
      },
    ]);
    expect(fields).toEqual([
      { name: 'auditTitle', kind: 'text', path: 'auditTitle', choosable: false },
      { name: 'hasScope', kind: 'condition', path: 'hasScope', choosable: false },
      {
        name: 'findings',
        kind: 'list',
        path: 'findings',
        choosable: true,
        fields: [
          { name: 'title', kind: 'text', path: 'findings.title', choosable: false },
          { name: 'photos', kind: 'photos', path: 'findings.photos', choosable: false },
        ],
      },
    ]);
  });

  it('takes a section with tags as optional when asked, and its fields go up a level', () => {
    const tags = [section('scope', [value('area')]), value('auditTitle')];

    expect(derive(tags, ['scope']).fields).toEqual([
      { name: 'scope', kind: 'condition', path: 'scope', choosable: true },
      { name: 'area', kind: 'text', path: 'scope.area', choosable: false },
      { name: 'auditTitle', kind: 'text', path: 'auditTitle', choosable: false },
    ]);
  });

  it('knows a section is optional when it also appears as {^x}, before or after', () => {
    const optional = [
      { name: 'scope', kind: 'condition' },
      { name: 'area', kind: 'text' },
      { name: 'reason', kind: 'text' },
    ];

    const tags = [section('scope', [value('area')]), inverted('scope', [value('reason')])];
    expect(derive(tags).schema.fields).toEqual(optional);
    expect(derive(tags).fields[0]?.choosable).toBe(false);
    expect(derive([inverted('scope')]).schema.fields).toEqual(optional.slice(0, 1));
  });

  it('sees the {^x} that sits inside another optional section', () => {
    const tags = [
      section('findings', [value('title')]),
      section('closed', [inverted('findings', [value('reason')])]),
    ];

    expect(derive(tags, ['closed']).schema.fields.map((f) => [f.name, f.kind])).toEqual([
      ['findings', 'condition'],
      ['title', 'text'],
      ['closed', 'condition'],
      ['reason', 'text'],
    ]);
  });

  it('keeps the path of a nested section when its parent becomes optional', () => {
    const tags = [section('findings', [section('evidence', [value('text')])])];

    expect(derive(tags).fields[0]?.fields?.[0]?.path).toBe('findings.evidence');
    expect(derive(tags, ['findings']).fields[1]).toMatchObject({
      path: 'findings.evidence',
      kind: 'list',
    });
    expect(derive(tags, ['findings', 'findings.evidence']).schema.fields).toEqual([
      { name: 'findings', kind: 'condition' },
      { name: 'evidence', kind: 'condition' },
      { name: 'text', kind: 'text' },
    ]);
  });

  it('counts a repeated tag once and joins the fields of a section used twice', () => {
    const tags = [
      value('auditTitle'),
      section('findings', [value('title')]),
      value('auditTitle'),
      section('findings', [value('title'), value('cause')]),
    ];

    expect(derive(tags).schema.fields).toEqual([
      { name: 'auditTitle', kind: 'text' },
      {
        name: 'findings',
        kind: 'list',
        fields: [
          { name: 'title', kind: 'text' },
          { name: 'cause', kind: 'text' },
        ],
      },
    ]);
  });

  it('allows the same name with two kinds in different levels', () => {
    const tags = [value('photos'), section('findings', [rawXml('photos')])];

    expect(issuesOf(tags)).toEqual([]);
  });

  it('takes what is shown while a field is empty as part of that field, not as another use', () => {
    expect(derive([value('date'), inverted('date')]).schema.fields).toEqual([
      { name: 'date', kind: 'text' },
    ]);
    expect(derive([inverted('signature'), rawXml('signature')]).schema.fields).toEqual([
      { name: 'signature', kind: 'photos' },
    ]);
  });

  it.each([
    ['a text and an inverted section with tags', [value('x'), inverted('x', [value('y')])], 'x'],
    ['a text and a photo field', [value('x'), rawXml('x')], 'x'],
    ['a text and a section', [value('x'), section('x', [value('y')])], 'x'],
    [
      'a text inside an optional section and a list outside',
      [section('x', [value('y')]), inverted('z', [value('x')])],
      'x',
    ],
    // {#x}{x}{/x}, the optional text: Fase 1 decides how it is filled.
    ['a section around a tag with its own name', [section('x', [value('x')])], 'x'],
  ] as const)('refuses the same name as %s', (_case, tags, path) => {
    expect(issuesOf([...tags])).toEqual([{ type: 'kind_conflict', path }]);
  });

  it.each(['.', 'Título', 'audit-title', 'nombre del auditor'])(
    'refuses the field name %s',
    (name) => {
      expect(issuesOf([section('findings', [value(name)])])).toEqual([
        { type: 'invalid_field_name', path: `findings.${name}` },
      ]);
    },
  );

  it('refuses a design without tags', () => {
    expect(issuesOf([])).toEqual([{ type: 'no_tags' }]);
  });

  it('refuses a fourth level, unless one of its sections is optional', () => {
    const tags = [section('a', [section('b', [section('c', [value('d')])])])];

    expect(issuesOf(tags)).toEqual([{ type: 'too_deep', path: 'a.b.c' }]);
    expect(issuesOf(tags, ['a'])).toEqual([]);
  });

  it('refuses more than 300 fields', () => {
    const texts = (count: number) =>
      Array.from({ length: count }, (_, i) => value(`f${String(i)}`));

    expect(issuesOf(texts(300))).toEqual([]);
    expect(issuesOf(texts(301))).toEqual([{ type: 'too_many_fields' }]);
  });

  it('gives every problem at once', () => {
    const tags = [
      value('Título'),
      value('area'),
      rawXml('area'),
      section('a', [section('b', [section('c', [value('d-1')])])]),
    ];

    expect(issuesOf(tags)).toEqual([
      { type: 'invalid_field_name', path: 'Título' },
      { type: 'kind_conflict', path: 'area' },
      { type: 'too_deep', path: 'a.b.c' },
      { type: 'invalid_field_name', path: 'a.b.c.d-1' },
    ]);
  });
});

describe('optionalSectionsOf', () => {
  it('proposes as optional what the previous version had as optional, at any level', () => {
    const tags = [
      section('scope', [value('area')]),
      section('findings', [section('evidence', [value('text')]), section('causes', [value('c')])]),
      section('scopes', [value('area')]),
    ];

    expect(
      optionalSectionsOf(tags, [
        { name: 'scope', kind: 'condition' },
        { name: 'area', kind: 'text' },
        {
          name: 'findings',
          kind: 'list',
          fields: [
            { name: 'evidence', kind: 'condition' },
            { name: 'causes', kind: 'list', fields: [{ name: 'c', kind: 'text' }] },
          ],
        },
      ]),
    ).toEqual(['scope', 'findings.evidence']);
  });
});
