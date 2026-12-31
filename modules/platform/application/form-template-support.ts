import { deriveFormSchema, type DerivedSchema, optionalSectionsOf } from '../domain/form-design.ts';
import { checkKnownFields, type KnownFieldsCheck } from '../domain/form-definition.ts';
import type { FormField } from '../domain/form-schema.ts';
import { latestLiveVersion } from '../domain/form-template-version.ts';
import type { AccessPolicy } from './access-policy.ts';
import type { Actor } from './actor.ts';
import type {
  ActivityLog,
  DesignInspection,
  FormDefinitions,
  FormDesignInspector,
  FormDesignStore,
  FormTemplateRepository,
  FormTemplateVersionView,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface FormTemplateDeps {
  templates: FormTemplateRepository;
  designs: FormDesignStore;
  inspector: FormDesignInspector;
  definitions: FormDefinitions;
  activityLog: ActivityLog;
  policy: AccessPolicy;
  today: () => string;
}

export type DesignRejection =
  Exclude<DesignInspection, { ok: true }> | Exclude<DerivedSchema, { ok: true }>;

// Null for a form the app does not fill: its tags are free.
export function checkAgainstCatalogue(
  deps: Pick<FormTemplateDeps, 'definitions'>,
  code: string,
  fields: readonly FormField[],
): KnownFieldsCheck | null {
  const definition = deps.definitions.list().find((d) => d.code === code);
  return definition ? checkKnownFields(definition, fields) : null;
}

type ReadDesign =
  | {
      ok: true;
      value: Extract<DerivedSchema, { ok: true }>['value'] & { sha256: string; sizeBytes: number };
    }
  | DesignRejection;

// Without optionalSections, the sections the design leaves open stay as the last live version had
// them: what an inspection shows is what a registration stores.
export async function readDesign(
  deps: Pick<FormTemplateDeps, 'inspector'>,
  input: {
    design: Uint8Array;
    optionalSections: readonly string[] | undefined;
    history: readonly FormTemplateVersionView[];
  },
): Promise<ReadDesign> {
  const inspection = await deps.inspector.inspect(input.design);
  if (!inspection.ok) return inspection;
  const { tags, sha256, sizeBytes } = inspection.value;
  const previous = latestLiveVersion(input.history)?.schema.fields ?? [];
  const derived = deriveFormSchema(
    tags,
    input.optionalSections ?? optionalSectionsOf(tags, previous),
  );
  return derived.ok ? { ok: true, value: { ...derived.value, sha256, sizeBytes } } : derived;
}

export const recordFormActivity = (
  deps: Pick<FormTemplateDeps, 'activityLog'>,
  actor: Actor,
  entry: {
    id: string;
    event: 'registered' | 'annulled';
    versionId: string;
    correlationId: string | undefined;
  },
): Promise<void> =>
  recordActivity(deps, {
    id: entry.id,
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: `platform:form_template:${entry.event}`,
    subject: { type: 'form_template_version', id: entry.versionId },
    ...(entry.correlationId === undefined ? {} : { correlationId: entry.correlationId }),
  });
