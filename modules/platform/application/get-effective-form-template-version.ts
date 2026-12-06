import type { FormTemplateRepository, FormTemplateVersionView } from './ports.ts';

// Effective on a date = the version with the greatest effective date on or before it.
export function getEffectiveFormTemplateVersion(
  deps: { templates: FormTemplateRepository },
  input: { entityId: string; code: string; on: string },
): Promise<FormTemplateVersionView | null> {
  return deps.templates.findEffective(input.entityId, input.code, input.on);
}
