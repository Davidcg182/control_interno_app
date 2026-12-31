import { err, ok, type Result } from '@app/kernel/result';
import {
  checkFormRegistration,
  checkFormVersionDetails,
  formTemplateObjectKey,
  FormTemplateVersion,
  type FormTemplateVersionError,
  type FormVersionDetails,
} from '../domain/form-template-version.ts';
import { knownFieldIssues } from '../domain/form-definition.ts';
import type { Actor } from './actor.ts';
import {
  checkAgainstCatalogue,
  type DesignRejection,
  type FormTemplateDeps,
  readDesign,
  recordFormActivity,
} from './form-template-support.ts';

export interface RegisterFormTemplateVersionInput extends FormVersionDetails {
  actor: Actor;
  // Reserved by the idempotency key: a retry finds the version it already stored.
  versionId: string;
  optionalSections?: readonly string[] | undefined;
  design: Uint8Array;
  correlationId?: string | undefined;
}

export interface RegisteredFormTemplateVersion {
  versionId: string;
  code: string;
  formVersion: string;
  effectiveFrom: string;
}

// Result carries no data in its error, so the failures that list details extend it here.
export type RegisterFormTemplateVersionResult =
  | Result<
      RegisteredFormTemplateVersion,
      FormTemplateVersionError | 'forbidden' | 'duplicate_version' | 'duplicate_effective_date'
    >
  | DesignRejection;

// The object goes first and the row last: a failed row leaves a harmless orphan object, while the
// reverse would leave a row pointing at nothing. Why: docs/diseno/010-F0-08-plantillas-versionadas.md.
export async function registerFormTemplateVersion(
  deps: FormTemplateDeps,
  input: RegisterFormTemplateVersionInput,
): Promise<RegisterFormTemplateVersionResult> {
  const { actor, versionId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:form_template:register')) return err('forbidden');
  const details = checkFormVersionDetails(input);
  if (!details.ok) return details;

  let stored: Omit<RegisteredFormTemplateVersion, 'versionId'> | null = await deps.templates.find(
    entityId,
    versionId,
  );
  if (!stored) {
    const history = await deps.templates.list(entityId, details.value.code);
    const read = await readDesign(deps, {
      ...input,
      optionalSections: input.optionalSections,
      history,
    });
    if (!read.ok) return read;
    const known = checkAgainstCatalogue(deps, details.value.code, read.value.schema.fields);
    const issues = known ? knownFieldIssues(known) : [];
    if (issues.length > 0) return { ok: false, error: 'invalid_template', issues };
    const allowed = checkFormRegistration(history, details.value);
    if (!allowed.ok) return allowed;
    const { schema, sha256, sizeBytes } = read.value;
    const version = FormTemplateVersion.create({
      ...details.value,
      id: versionId,
      entityId,
      schema,
      design: { objectKey: formTemplateObjectKey(entityId, versionId), sha256, sizeBytes },
      registeredBy: actor.displayName,
      registeredByUserId: actor.userId,
    });
    if (!version.ok) return version;
    await deps.designs.put(version.value.design.objectKey, input.design);
    const saved = await deps.templates.save(version.value);
    if (!saved.ok) return saved;
    stored = version.value;
  }
  await recordFormActivity(deps, actor, {
    id: versionId,
    event: 'registered',
    versionId,
    correlationId,
  });
  const { code, formVersion, effectiveFrom } = stored;
  return ok({ versionId, code, formVersion, effectiveFrom });
}
