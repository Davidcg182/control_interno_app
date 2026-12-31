import { err, ok, type Result } from '@app/kernel/result';
import type { Actor } from './actor.ts';
import type { FormTemplateDeps } from './form-template-support.ts';

// The base design with its tags, for the head of control to make the entity's own from it.
export async function getBaseForm(
  deps: Pick<FormTemplateDeps, 'definitions' | 'policy'>,
  input: { actor: Actor; code: string },
): Promise<Result<Uint8Array, 'forbidden' | 'unknown_form'>> {
  const { actor, code } = input;
  if (!deps.policy.can(actor, 'platform:form_template:read')) return err('forbidden');
  if (!deps.definitions.list().some((d) => d.code === code)) return err('unknown_form');
  return ok(await deps.definitions.baseDesign(code));
}
