import { err, ok, type Result } from '@app/kernel/result';

export const formFieldKinds = ['text', 'condition', 'list', 'photos'] as const;
export type FormFieldKind = (typeof formFieldKinds)[number];

export interface FormField {
  readonly name: string;
  readonly kind: FormFieldKind;
  readonly label?: string | undefined;
  readonly fields?: readonly FormField[] | undefined;
}

export type FormSchemaError =
  | 'invalid_field_name'
  | 'duplicate_field_name'
  | 'empty_list'
  | 'fields_outside_list'
  | 'too_deep'
  | 'too_many_fields';

// A field name is a docxtemplater tag: no spaces, dashes or accents, so a typo cannot hide.
const fieldName = /^[a-z][a-zA-Z0-9]*$/;
const maxDepth = 3;
const maxFields = 300;

export class FormSchema {
  readonly fields: readonly FormField[];

  private constructor(fields: readonly FormField[]) {
    this.fields = fields;
  }

  static create(input: { fields: readonly FormField[] }): Result<FormSchema, FormSchemaError> {
    let count = 0;
    const checkLevel = (
      fields: readonly FormField[],
      depth: number,
    ): FormSchemaError | undefined => {
      if (depth > maxDepth) return 'too_deep';
      const names = new Set<string>();
      for (const field of fields) {
        count += 1;
        if (!fieldName.test(field.name)) return 'invalid_field_name';
        if (names.has(field.name)) return 'duplicate_field_name';
        names.add(field.name);
        if (field.kind !== 'list') {
          if (field.fields !== undefined) return 'fields_outside_list';
          continue;
        }
        if (field.fields === undefined || field.fields.length === 0) return 'empty_list';
        const nested = checkLevel(field.fields, depth + 1);
        if (nested) return nested;
      }
      return undefined;
    };
    const error = checkLevel(input.fields, 1);
    if (error) return err(error);
    if (count > maxFields) return err('too_many_fields');
    return ok(new FormSchema(input.fields));
  }
}
