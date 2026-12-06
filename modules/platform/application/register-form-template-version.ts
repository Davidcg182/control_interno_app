import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { type DesignMismatch, matchDesignToSchema } from '../domain/form-design.ts';
import { type FormField, FormSchema, type FormSchemaError } from '../domain/form-schema.ts';
import {
  formTemplateObjectKey,
  FormTemplateVersion,
  type FormTemplateVersionError,
} from '../domain/form-template-version.ts';
import type {
  DesignInspection,
  FormDesignInspector,
  FormDesignStore,
  FormTemplateRepository,
} from './ports.ts';

export interface RegisterFormTemplateVersionInput {
  entityId: string;
  code: string;
  formVersion: string;
  title: string;
  effectiveFrom: string;
  schema: { fields: readonly FormField[] };
  design: Uint8Array;
  versionId?: string;
}

export interface RegisteredFormTemplateVersion {
  versionId: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
}

// Result carries no data in its error, so the two failures that list details extend it here.
export type RegisterFormTemplateVersionResult =
  | Result<
      RegisteredFormTemplateVersion,
      FormSchemaError | FormTemplateVersionError | 'duplicate_version' | 'duplicate_effective_date'
    >
  | Exclude<DesignInspection, { ok: true }>
  | { ok: false; error: 'design_mismatch'; mismatches: DesignMismatch[] };

// The object goes first and the row last: a failed row leaves a harmless orphan object, while the
// reverse would leave a row pointing at nothing. Why: docs/diseno/010-F0-08-plantillas-versionadas.md.
export async function registerFormTemplateVersion(
  deps: {
    templates: FormTemplateRepository;
    designs: FormDesignStore;
    inspector: FormDesignInspector;
  },
  input: RegisterFormTemplateVersionInput,
): Promise<RegisterFormTemplateVersionResult> {
  const schema = FormSchema.create(input.schema);
  if (!schema.ok) return schema;
  const inspection = await deps.inspector.inspect(input.design);
  if (!inspection.ok) return inspection;
  const mismatches = matchDesignToSchema(inspection.value.tags, schema.value.fields);
  if (mismatches.length > 0) return { ok: false, error: 'design_mismatch', mismatches };

  const versionId = input.versionId ?? newId();
  const { sha256, sizeBytes } = inspection.value;
  const version = FormTemplateVersion.create({
    id: versionId,
    entityId: input.entityId,
    code: input.code,
    formVersion: input.formVersion,
    title: input.title,
    effectiveFrom: input.effectiveFrom,
    schema: schema.value,
    design: { objectKey: formTemplateObjectKey(input.entityId, versionId), sha256, sizeBytes },
  });
  if (!version.ok) return version;

  await deps.designs.put(version.value.design.objectKey, input.design);
  const saved = await deps.templates.save(version.value);
  if (!saved.ok) return err(saved.error);
  return ok({ versionId, objectKey: version.value.design.objectKey, sha256, sizeBytes });
}
