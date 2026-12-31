import { err, ok, type Result } from '@app/kernel/result';
import type { FormField } from '../domain/form-schema.ts';
import {
  chooseForm,
  type DescribedForm,
  type DescribeFormDeps,
  type DescribeFormInput,
} from './describe-form.ts';
import type { DocumentRenderer, FormDesignStore, FormValues, PdfConverter } from './ports.ts';

export interface RenderFormDeps extends DescribeFormDeps {
  designs: FormDesignStore;
  renderer: DocumentRenderer;
  pdf: PdfConverter;
}

export interface RenderFormInput extends DescribeFormInput {
  values: FormValues;
  output: 'docx' | 'pdf';
}

export interface RenderedForm {
  bytes: Uint8Array;
  form: DescribedForm;
}

// Every field of the design at every level: one left out of a list row would take the value of the
// level above. Photos stay empty until they can be inserted as files.
const complete = (fields: readonly FormField[], values: FormValues): FormValues =>
  Object.fromEntries(
    fields.map(({ name, kind, fields: nested = [] }): [string, FormValues[string]] => {
      const value = values[name];
      if (kind === 'condition') return [name, value === true];
      if (kind === 'list') {
        const rows = typeof value === 'object' ? value : [];
        return [name, rows.map((row) => complete(nested, row))];
      }
      return [name, kind === 'text' && typeof value === 'string' ? value : ''];
    }),
  );

export async function renderForm(
  deps: RenderFormDeps,
  input: RenderFormInput,
): Promise<
  Result<RenderedForm, 'unknown_form' | 'renderer_busy' | 'render_failed' | 'pdf_unavailable'>
> {
  const chosen = await chooseForm(deps, input);
  if (!chosen.ok) return chosen;
  const { definition, version, form } = chosen.value;
  const design = version
    ? await deps.designs.get(version.design)
    : await deps.definitions.baseDesign(definition.code);
  const { fields } = version ? version.schema : definition;
  const filled = await deps.renderer.fill(design, complete(fields, input.values));
  if (!filled.ok) return err(filled.error === 'busy' ? 'renderer_busy' : 'render_failed');
  if (input.output === 'docx') return ok({ bytes: filled.value, form });
  const converted = await deps.pdf.convert(filled.value);
  return converted.ok ? ok({ bytes: converted.value, form }) : err('pdf_unavailable');
}
