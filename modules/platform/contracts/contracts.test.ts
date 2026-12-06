import { describe, expect, it } from 'vitest';
import { formFieldKinds } from '../domain/form-schema.ts';
import { formFieldKindSchema, formSchemaInputSchema } from './index.ts';

describe('platform contracts', () => {
  it('lists the same form field kinds as the domain', () => {
    expect(formFieldKindSchema.options).toEqual([...formFieldKinds]);
  });

  it('reads a nested form schema and rejects unknown keys, so a typo does not pass silently', () => {
    const schema = {
      fields: [
        { name: 'auditTitle', kind: 'text', label: 'Título' },
        { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
      ],
    };

    expect(formSchemaInputSchema.parse(schema)).toEqual(schema);
    expect(
      formSchemaInputSchema.safeParse({ fields: [{ name: 'x', kind: 'text', feilds: [] }] })
        .success,
    ).toBe(false);
    expect(formSchemaInputSchema.safeParse({ fields: [{ name: 'x', kind: 'date' }] }).success).toBe(
      false,
    );
  });
});
