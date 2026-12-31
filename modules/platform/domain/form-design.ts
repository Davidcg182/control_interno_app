import type { Result } from '@app/kernel/result';
import {
  type FormField,
  type FormFieldKind,
  formLimits,
  FormSchema,
  isFieldName,
} from './form-schema.ts';

export type DesignTagKind = 'value' | 'section' | 'inverted_section' | 'raw_xml';

// Engine-neutral view of the tags of a design: the domain never sees docxtemplater types.
export interface DesignTag {
  readonly name: string;
  readonly kind: DesignTagKind;
  readonly children: readonly DesignTag[];
}

// The path is the one of the tag in the design ('findings.evidence'): it does not change when a
// section above becomes optional.
export type DesignIssue =
  | { readonly type: 'no_tags' | 'too_many_fields' }
  | {
      readonly type:
        | 'invalid_field_name'
        | 'kind_conflict'
        | 'too_deep'
        // Only in a form the app fills: a tag it has no value for, or of another kind.
        | 'unknown_field'
        | 'wrong_kind';
      readonly path: string;
    };

export interface DerivedField {
  readonly name: string;
  readonly kind: FormFieldKind;
  readonly path: string;
  // The design does not say whether this section repeats or is optional.
  readonly choosable: boolean;
  readonly fields?: readonly DerivedField[];
}

export type DerivedSchema =
  | { ok: true; value: { schema: FormSchema; fields: readonly DerivedField[] } }
  | { ok: false; error: 'invalid_template'; issues: readonly DesignIssue[] };

interface PlacedTag {
  readonly tag: DesignTag;
  readonly path: string;
}

type IsOptional = (place: { readonly path: string; readonly scope: readonly string[] }) => boolean;

const placed = (tags: readonly DesignTag[], prefix: string): PlacedTag[] =>
  tags.map((tag) => ({ tag, path: `${prefix}${tag.name}` }));

const isSection = ({ tag }: PlacedTag) => tag.kind === 'section' || tag.kind === 'inverted_section';

const isDecidedByDesign = (uses: readonly PlacedTag[]) =>
  uses.some(({ tag }) => tag.kind === 'inverted_section') ||
  uses.every(({ tag }) => tag.children.length === 0);

// {x}{^x}____{/x} is one field: the line to write on, shown while it has no value.
const withoutBlanks = (uses: readonly PlacedTag[]) =>
  uses.every(isSection)
    ? uses
    : uses.filter(({ tag }) => tag.kind !== 'inverted_section' || tag.children.length > 0);

// An optional section does not open a level (docxtemplater keeps the scope with a boolean): its tags
// join the level that contains it, where they may reveal that another section is optional too.
function levelOf(tags: readonly PlacedTag[], scope: readonly string[], isOptional: IsOptional) {
  const optional = new Set<string>();
  const expand = (level: readonly PlacedTag[]): PlacedTag[] =>
    level.flatMap((use) =>
      isSection(use) && optional.has(use.tag.name)
        ? [use, ...expand(placed(use.tag.children, `${use.path}.`))]
        : [use],
    );
  for (;;) {
    const uses = Map.groupBy(expand(tags), ({ tag }) => tag.name);
    const found = [...uses].filter(
      ([name, named]) =>
        !optional.has(name) &&
        named.every(isSection) &&
        (isDecidedByDesign(named) || named.some(({ path }) => isOptional({ path, scope }))),
    );
    if (found.length === 0) return { uses, optional };
    for (const [name] of found) optional.add(name);
  }
}

function derive(tags: readonly DesignTag[], isOptional: IsOptional) {
  const issues: DesignIssue[] = tags.length === 0 ? [{ type: 'no_tags' }] : [];
  let count = 0;

  const fieldsOf = (level: readonly PlacedTag[], scope: readonly string[]): DerivedField[] => {
    const { uses, optional } = levelOf(level, scope, isOptional);
    return [...uses].map(([name, all]) => {
      count += 1;
      const named = withoutBlanks(all);
      const path = named[0]?.path ?? name;
      if (!isFieldName(name)) issues.push({ type: 'invalid_field_name', path });
      const section = named.every(isSection);
      // {#x}{x}{/x} is not a list: it is an optional text, which a design cannot use yet.
      const wrapsItself = named.some(({ tag }) => tag.children.some((c) => c.name === name));
      if (wrapsItself || (!section && new Set(named.map(({ tag }) => tag.kind)).size > 1)) {
        issues.push({ type: 'kind_conflict', path });
      }
      if (!section) {
        const kind = named[0]?.tag.kind === 'raw_xml' ? 'photos' : 'text';
        return { name, kind, path, choosable: false };
      }
      const choosable = !isDecidedByDesign(named);
      if (optional.has(name)) return { name, kind: 'condition', path, choosable };
      if (scope.length + 1 === formLimits.maxDepth) issues.push({ type: 'too_deep', path });
      const inside = named.flatMap((use) => placed(use.tag.children, `${use.path}.`));
      return { name, kind: 'list', path, choosable, fields: fieldsOf(inside, [...scope, name]) };
    });
  };

  const fields = fieldsOf(placed(tags, ''), []);
  if (count > formLimits.maxFields) issues.push({ type: 'too_many_fields' });
  return { fields, issues };
}

const toFormField = ({ name, kind, fields }: DerivedField): FormField =>
  fields ? { name, kind, fields: fields.map(toFormField) } : { name, kind };

// The schema comes from the tags, with every problem at once so the design is fixed in one pass.
export function deriveFormSchema(
  tags: readonly DesignTag[],
  optionalSections: readonly string[],
): DerivedSchema {
  const chosen = new Set(optionalSections);
  const { fields, issues } = derive(tags, ({ path }) => chosen.has(path));
  if (issues.length > 0) return { ok: false, error: 'invalid_template', issues };
  const schema: Result<FormSchema, string> = FormSchema.create({ fields: fields.map(toFormField) });
  if (!schema.ok) throw new Error(`A derived schema broke its own rules: ${schema.error}`);
  return { ok: true, value: { schema: schema.value, fields } };
}

// What to propose for the sections the design leaves open: what the previous version said.
export function optionalSectionsOf(
  tags: readonly DesignTag[],
  previous: readonly FormField[],
): string[] {
  const wasOptional: IsOptional = ({ path, scope }) => {
    const level = scope.reduce<readonly FormField[]>(
      (fields, name) => fields.find((f) => f.name === name)?.fields ?? [],
      previous,
    );
    const name = path.slice(path.lastIndexOf('.') + 1);
    return level.some((f) => f.name === name && f.kind === 'condition');
  };
  const chosen = (fields: readonly DerivedField[]): string[] =>
    fields.flatMap((f) => [
      ...(f.choosable && f.kind === 'condition' ? [f.path] : []),
      ...chosen(f.fields ?? []),
    ]);
  return chosen(derive(tags, wasOptional).fields);
}
