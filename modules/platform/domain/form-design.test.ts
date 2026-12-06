import { describe, expect, it } from 'vitest';
import { type DesignTag, matchDesignToSchema } from './form-design.ts';
import type { FormField } from './form-schema.ts';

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

const findingsSchema: FormField[] = [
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
];

describe('matchDesignToSchema', () => {
  it('finds no mismatch when every tag has its field with the matching kind', () => {
    const tags = [
      value('auditTitle'),
      section('hasScope'),
      section('findings', [value('title'), rawXml('photos')]),
    ];

    expect(matchDesignToSchema(tags, findingsSchema)).toEqual([]);
  });

  it('reports a tag the schema does not declare, with its path', () => {
    const tags = [
      value('auditTitle'),
      value('signature'),
      section('hasScope'),
      section('findings', [value('title'), rawXml('photos'), value('cause')]),
    ];

    expect(matchDesignToSchema(tags, findingsSchema)).toEqual([
      { type: 'unknown_tag', path: 'signature' },
      { type: 'unknown_tag', path: 'findings[].cause' },
    ]);
  });

  it('reports a field the design does not use, with its path', () => {
    const tags = [value('auditTitle'), section('findings', [value('title')])];

    expect(matchDesignToSchema(tags, findingsSchema)).toEqual([
      { type: 'unused_field', path: 'hasScope' },
      { type: 'unused_field', path: 'findings[].photos' },
    ]);
  });

  it.each([
    ['a raw XML tag where the schema says text', rawXml('auditTitle'), 'text', 'raw_xml'],
    ['a value tag where the schema says list', value('findings'), 'list', 'value'],
    [
      'a section without children where the schema says photos',
      section('photos'),
      'photos',
      'section',
    ],
    [
      'an inverted section where the schema says list',
      inverted('findings'),
      'list',
      'inverted_section',
    ],
  ] as const)('reports %s as kind_mismatch', (_case, tag, expected, found) => {
    const schema: FormField[] = [
      { name: 'auditTitle', kind: 'text' },
      { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
      { name: 'photos', kind: 'photos' },
    ];
    const others = [value('auditTitle'), section('findings', [value('title')]), rawXml('photos')];
    const tags = [...others.filter((t) => t.name !== tag.name), tag];

    expect(matchDesignToSchema(tags, schema)).toEqual([
      { type: 'kind_mismatch', path: tag.name, expected, found },
    ]);
  });

  it('accepts a condition as section and as inverted section ("if" and "else")', () => {
    const schema: FormField[] = [{ name: 'hasScope', kind: 'condition' }];

    expect(matchDesignToSchema([section('hasScope'), inverted('hasScope')], schema)).toEqual([]);
    expect(matchDesignToSchema([inverted('hasScope')], schema)).toEqual([]);
  });

  it('matches the children of a condition against the level that contains it', () => {
    const tags = [
      section('hasScope', [value('auditTitle')]),
      section('findings', [value('title'), section('hasScope', [rawXml('photos')])]),
    ];
    const schema: FormField[] = [
      ...findingsSchema.slice(0, 2),
      {
        name: 'findings',
        kind: 'list',
        fields: [
          { name: 'title', kind: 'text' },
          { name: 'photos', kind: 'photos' },
          { name: 'hasScope', kind: 'condition' },
        ],
      },
    ];

    expect(matchDesignToSchema(tags, schema)).toEqual([]);
  });

  it('matches the children of a list against its fields, three levels deep', () => {
    const schema: FormField[] = [
      {
        name: 'findings',
        kind: 'list',
        fields: [{ name: 'causes', kind: 'list', fields: [{ name: 'text', kind: 'text' }] }],
      },
    ];
    const tags = [section('findings', [section('causes', [value('text'), value('extra')])])];

    expect(matchDesignToSchema(tags, schema)).toEqual([
      { type: 'unknown_tag', path: 'findings[].causes[].extra' },
    ]);
  });

  it('counts a field used several times as used and a repeated tag as one tag', () => {
    const tags = [
      value('auditTitle'),
      value('auditTitle'),
      value('signature'),
      value('signature'),
      section('hasScope'),
      section('findings', [value('title')]),
      section('findings', [rawXml('photos')]),
    ];

    expect(matchDesignToSchema(tags, findingsSchema)).toEqual([
      { type: 'unknown_tag', path: 'signature' },
    ]);
  });

  it('returns every mismatch at once and does not report the fields of a mismatched list', () => {
    const tags = [rawXml('auditTitle'), value('findings'), value('signature')];

    expect(matchDesignToSchema(tags, findingsSchema)).toEqual([
      { type: 'kind_mismatch', path: 'auditTitle', expected: 'text', found: 'raw_xml' },
      { type: 'kind_mismatch', path: 'findings', expected: 'list', found: 'value' },
      { type: 'unknown_tag', path: 'signature' },
      { type: 'unused_field', path: 'hasScope' },
    ]);
  });
});
