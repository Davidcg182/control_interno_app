import { err, ok, type Result } from '@app/kernel/result';
import { latestLiveVersion } from '../domain/form-template-version.ts';
import type { Actor } from './actor.ts';
import type { FormTemplateDeps } from './form-template-support.ts';
import type { FormTemplateVersionView } from './ports.ts';

export const formVersionStatuses = ['effective', 'scheduled', 'superseded', 'annulled'] as const;
export type FormVersionStatus = (typeof formVersionStatuses)[number];

export interface FormVersionSummary {
  versionId: string;
  formVersion: string;
  title: string;
  effectiveFrom: string;
  status: FormVersionStatus;
  annullable: boolean;
  // Null in what the technical team registered by command.
  sourceFile: string | null;
  registeredBy: string | null;
  annulment: { annulledBy: string; note: string } | null;
}

export interface FormTemplateSummary {
  code: string;
  title: string;
  versions: FormVersionSummary[];
}

export interface FormTemplateList {
  formTemplates: FormTemplateSummary[];
  // The forms the app fills, each with a base design to download.
  baseForms: { code: string; title: string }[];
}

function summaryOf(
  code: string,
  history: readonly FormTemplateVersionView[],
  today: string,
): FormTemplateSummary {
  const live = history.filter((v) => !v.annulment);
  const effective = latestLiveVersion(live.filter((v) => v.effectiveFrom <= today));
  const latest = latestLiveVersion(live);
  const statusOf = (version: FormTemplateVersionView): FormVersionStatus => {
    if (version.annulment) return 'annulled';
    if (version.effectiveFrom > today) return 'scheduled';
    return version.id === effective?.id ? 'effective' : 'superseded';
  };
  return {
    code,
    title: (effective ?? latest ?? history.at(-1))?.title ?? code,
    versions: history.toReversed().map((version) => ({
      versionId: version.id,
      formVersion: version.formVersion,
      title: version.title,
      effectiveFrom: version.effectiveFrom,
      status: statusOf(version),
      annullable: version.id === latest?.id,
      sourceFile: version.sourceFile ?? null,
      registeredBy: version.registeredBy ?? null,
      annulment: version.annulment
        ? { annulledBy: version.annulment.annulledBy, note: version.annulment.note }
        : null,
    })),
  };
}

export async function listFormTemplates(
  deps: Pick<FormTemplateDeps, 'templates' | 'definitions' | 'policy' | 'today'>,
  input: { actor: Actor },
): Promise<Result<FormTemplateList, 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'platform:form_template:read')) return err('forbidden');
  const byCode = Map.groupBy(await deps.templates.list(actor.entityId), (v) => v.code);
  return ok({
    formTemplates: [...byCode].map(([code, history]) => summaryOf(code, history, deps.today())),
    baseForms: deps.definitions.list().map(({ code, title }) => ({ code, title })),
  });
}
