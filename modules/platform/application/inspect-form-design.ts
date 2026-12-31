import { err, ok, type Result } from '@app/kernel/result';
import type { KnownFieldsCheck } from '../domain/form-definition.ts';
import type { DerivedField } from '../domain/form-design.ts';
import { compareFormSchemas, type FormSchemaChanges } from '../domain/form-schema.ts';
import {
  checkDesignFileName,
  isFormCode,
  latestLiveVersion,
} from '../domain/form-template-version.ts';
import type { Actor } from './actor.ts';
import {
  checkAgainstCatalogue,
  type DesignRejection,
  type FormTemplateDeps,
  readDesign,
} from './form-template-support.ts';

export interface InspectFormDesignInput {
  actor: Actor;
  code: string;
  sourceFile: string;
  optionalSections?: readonly string[] | undefined;
  design: Uint8Array;
}

export interface InspectedFormDesign {
  fields: readonly DerivedField[];
  // Against the last live version, or null when the form is new.
  comparison: (FormSchemaChanges & { formVersion: string }) | null;
  // Against the fields the app fills, or null when it does not fill this form.
  knownFields: KnownFieldsCheck | null;
}

// What the head of control reviews before registering. It stores nothing.
export async function inspectFormDesign(
  deps: Pick<FormTemplateDeps, 'templates' | 'inspector' | 'definitions' | 'policy'>,
  input: InspectFormDesignInput,
): Promise<
  | Result<
      InspectedFormDesign,
      'forbidden' | 'invalid_code' | 'invalid_source_file' | 'unsupported_file_extension'
    >
  | DesignRejection
> {
  const { actor, code, design, optionalSections } = input;
  if (!deps.policy.can(actor, 'platform:form_template:register')) return err('forbidden');
  if (!isFormCode(code)) return err('invalid_code');
  const fileName = checkDesignFileName(input.sourceFile);
  if (!fileName.ok) return fileName;
  const history = await deps.templates.list(actor.entityId, code);
  const read = await readDesign(deps, { design, optionalSections, history });
  if (!read.ok) return read;
  const { schema, fields } = read.value;
  const previous = latestLiveVersion(history);
  return ok({
    fields,
    comparison: previous
      ? {
          formVersion: previous.formVersion,
          ...compareFormSchemas(previous.schema.fields, schema.fields),
        }
      : null,
    knownFields: checkAgainstCatalogue(deps, code, schema.fields),
  });
}
