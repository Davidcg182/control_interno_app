import type { FormField, FormFieldKind } from './form-schema.ts';

export type DesignTagKind = 'value' | 'section' | 'inverted_section' | 'raw_xml';

// Engine-neutral view of the tags of a design: the domain never sees docxtemplater types.
export interface DesignTag {
  readonly name: string;
  readonly kind: DesignTagKind;
  readonly children: readonly DesignTag[];
}

export type DesignMismatch =
  | { readonly type: 'unknown_tag' | 'unused_field'; readonly path: string }
  | {
      readonly type: 'kind_mismatch';
      readonly path: string;
      readonly expected: FormFieldKind;
      readonly found: DesignTagKind;
    };

const accepts: Record<FormFieldKind, readonly DesignTagKind[]> = {
  text: ['value'],
  photos: ['raw_xml'],
  list: ['section'],
  condition: ['section', 'inverted_section'],
};

// Exact match both ways, and every difference at once so the operator fixes the design in one pass.
// A condition does not open a scope (docxtemplater keeps the scope with a boolean): its children
// are matched against the level that contains it.
export function matchDesignToSchema(
  tags: readonly DesignTag[],
  fields: readonly FormField[],
): DesignMismatch[] {
  const mismatches = new Map<string, DesignMismatch>();
  const report = (mismatch: DesignMismatch) => {
    mismatches.set(`${mismatch.type}:${mismatch.path}`, mismatch);
  };
  const named = new Set<string>();
  const matchedLists = new Set<string>();

  const walk = (level: readonly DesignTag[], scope: readonly FormField[], prefix: string) => {
    for (const tag of level) {
      const path = `${prefix}${tag.name}`;
      const field = scope.find((f) => f.name === tag.name);
      if (!field) {
        report({ type: 'unknown_tag', path });
        continue;
      }
      named.add(path);
      if (!accepts[field.kind].includes(tag.kind)) {
        report({ type: 'kind_mismatch', path, expected: field.kind, found: tag.kind });
        continue;
      }
      if (field.kind === 'list') {
        matchedLists.add(path);
        walk(tag.children, field.fields ?? [], `${path}[].`);
      } else {
        walk(tag.children, scope, prefix);
      }
    }
  };

  const findUnused = (scope: readonly FormField[], prefix: string) => {
    for (const field of scope) {
      const path = `${prefix}${field.name}`;
      if (!named.has(path)) report({ type: 'unused_field', path });
      if (matchedLists.has(path)) findUnused(field.fields ?? [], `${path}[].`);
    }
  };

  walk(tags, fields, '');
  findUnused(fields, '');
  return [...mismatches.values()];
}
