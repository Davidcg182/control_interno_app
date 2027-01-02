import { isUuid, newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { checkFormAnnulment } from '../domain/form-template-version.ts';
import type { Actor } from './actor.ts';
import { type FormTemplateDeps, recordFormActivity } from './form-template-support.ts';

export interface AnnulFormTemplateVersionInput {
  actor: Actor;
  versionId: string;
  note: string;
  correlationId?: string | undefined;
}

// Either head of control may annul what the other registered: the forms belong to the entity.
export async function annulFormTemplateVersion(
  deps: Pick<FormTemplateDeps, 'templates' | 'activityLog' | 'policy'>,
  input: AnnulFormTemplateVersionInput,
): Promise<
  Result<
    { versionId: string; code: string },
    'forbidden' | 'version_not_found' | 'invalid_note' | 'not_latest'
  >
> {
  const { actor, versionId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:form_template:annul')) return err('forbidden');
  const version = isUuid(versionId) ? await deps.templates.find(entityId, versionId) : null;
  if (!version) return err('version_not_found');
  const { code } = version;
  const requested = {
    id: newId(),
    entityId,
    versionId,
    annulledBy: actor.displayName,
    annulledByUserId: actor.userId,
    note: input.note,
  };
  const check = async () =>
    checkFormAnnulment(await deps.templates.list(entityId, code), requested);

  let checked = await check();
  // Refused by the store: another head of control decided first, and checking again says what.
  if (checked.ok && checked.value.status === 'new') {
    if (!(await deps.templates.saveAnnulment(checked.value.annulment))) {
      checked = await check();
      // Another version came and was annulled in between: nothing was kept, so nothing is recorded.
      if (checked.ok && checked.value.status === 'new') return err('not_latest');
    }
  }
  if (!checked.ok) return checked;
  const { annulment } = checked.value;
  if (annulment.annulledByUserId === actor.userId) {
    await recordFormActivity(deps, actor, {
      id: annulment.id,
      event: 'annulled',
      versionId,
      correlationId,
    });
  }
  return ok({ versionId, code });
}
