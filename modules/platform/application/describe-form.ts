import { err, ok, type Result } from '@app/kernel/result';
import type { FormDefinition } from '../domain/form-definition.ts';
import { chooseFormVersion } from '../domain/form-template-version.ts';
import type { FormDefinitions, FormTemplateRepository, FormTemplateVersionView } from './ports.ts';

export interface DescribeFormDeps {
  templates: FormTemplateRepository;
  definitions: FormDefinitions;
  today: () => string;
}

export interface DescribeFormInput {
  entityId: string;
  code: string;
  // The version the document has been using, if any.
  pinnedVersionId: string | null;
  // The day the work behind the document began, as YYYY-MM-DD.
  createdOn: string;
}

export type DescribedForm =
  { source: 'official'; versionId: string; formVersion: string } | { source: 'provisional' };

export async function chooseForm(
  deps: DescribeFormDeps,
  { entityId, code, pinnedVersionId, createdOn }: DescribeFormInput,
): Promise<
  Result<
    {
      definition: FormDefinition;
      version: FormTemplateVersionView | undefined;
      form: DescribedForm;
    },
    'unknown_form'
  >
> {
  const definition = deps.definitions.list().find((d) => d.code === code);
  if (!definition) return err('unknown_form');
  const history = await deps.templates.list(entityId, code);
  const version = chooseFormVersion(history, { pinnedVersionId, createdOn, today: deps.today() });
  const form: DescribedForm = version
    ? { source: 'official', versionId: version.id, formVersion: version.formVersion }
    : { source: 'provisional' };
  return ok({ definition, version, form });
}

// Which design a document would come out with, without opening it. The caller has already decided
// that the actor may see the document.
export async function describeForm(
  deps: DescribeFormDeps,
  input: DescribeFormInput,
): Promise<Result<DescribedForm, 'unknown_form'>> {
  const chosen = await chooseForm(deps, input);
  return chosen.ok ? ok(chosen.value.form) : chosen;
}
