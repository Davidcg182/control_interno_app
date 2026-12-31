import type { DesignIssue } from './form-design.ts';
import { compareFormSchemas, type FormField, type FormFieldKind } from './form-schema.ts';

// A form the app fills: the fields it has values for. The module that owns the document says them.
export interface FormDefinition {
  readonly code: string;
  readonly title: string;
  readonly fields: readonly FormField[];
}

export interface KnownFieldsCheck {
  readonly unknown: readonly string[];
  readonly mismatched: readonly {
    readonly path: string;
    readonly expected: FormFieldKind;
    readonly found: FormFieldKind;
  }[];
  readonly missing: readonly string[];
}

export function checkKnownFields(
  definition: FormDefinition,
  fields: readonly FormField[],
): KnownFieldsCheck {
  const { added, removed, changed } = compareFormSchemas(definition.fields, fields);
  return {
    unknown: added,
    mismatched: changed.map(({ path, from, to }) => ({ path, expected: from, found: to })),
    missing: removed,
  };
}

// A missing field is a choice of the entity; the others would come out empty or broken.
export const knownFieldIssues = ({ unknown, mismatched }: KnownFieldsCheck): DesignIssue[] => [
  ...unknown.map((path) => ({ type: 'unknown_field' as const, path })),
  ...mismatched.map(({ path }) => ({ type: 'wrong_kind' as const, path })),
];
