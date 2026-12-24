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
export const formLimits = { maxDepth: 3, maxFields: 300 } as const;

export const isFieldName = (name: string): boolean => fieldName.test(name);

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
      if (depth > formLimits.maxDepth) return 'too_deep';
      const names = new Set<string>();
      for (const field of fields) {
        count += 1;
        if (!isFieldName(field.name)) return 'invalid_field_name';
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
    if (count > formLimits.maxFields) return err('too_many_fields');
    return ok(new FormSchema(input.fields));
  }
}

export interface FormSchemaChanges {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly {
    readonly path: string;
    readonly from: FormFieldKind;
    readonly to: FormFieldKind;
  }[];
}

// A list that appears, goes away or stops repeating counts once, without its fields.
export function compareFormSchemas(
  before: readonly FormField[],
  after: readonly FormField[],
  prefix = '',
): FormSchemaChanges {
  const pathOf = (field: FormField) => `${prefix}${field.name}`;
  const missingFrom = (others: readonly FormField[]) => (field: FormField) =>
    !others.some((other) => other.name === field.name);
  const nested: FormSchemaChanges[] = [];
  const changed: { path: string; from: FormFieldKind; to: FormFieldKind }[] = [];
  for (const field of after) {
    const old = before.find((f) => f.name === field.name);
    if (!old) continue;
    const path = pathOf(field);
    if (old.kind !== field.kind) changed.push({ path, from: old.kind, to: field.kind });
    else nested.push(compareFormSchemas(old.fields ?? [], field.fields ?? [], `${path}.`));
  }
  return {
    added: [...nested.flatMap((n) => n.added), ...after.filter(missingFrom(before)).map(pathOf)],
    removed: [
      ...nested.flatMap((n) => n.removed),
      ...before.filter(missingFrom(after)).map(pathOf),
    ],
    changed: [...changed, ...nested.flatMap((n) => n.changed)],
  };
}
