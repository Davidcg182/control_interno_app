import type { FormTemplateListDto, FormVersionDto } from '@app/platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useId, useState } from 'react';
import {
  annulFormVersion,
  downloadBaseForm,
  formTemplatesQueryOptions,
} from '@/api/form-templates';
import { useActor } from '@/api/session';
import { DecisionDialog } from '@/components/decision-dialog';
import { FormTemplateProblem } from '@/components/form-template-problem';
import { FormVersionForm } from '@/components/form-version-form';
import { NoAccess } from '@/components/no-access';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import { formatDay } from '@/lib/format-day';
import { saveFile } from '@/lib/save-file';

export const Route = createFileRoute('/_authenticated/form-templates')({
  component: FormTemplatesPage,
});

function FormTemplatesPage() {
  const { capabilities } = useActor();
  if (!capabilities.includes('platform:form_template:read')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Formatos</h1>
        <p className="text-muted-foreground">
          Los formatos oficiales de tu entidad, con los que se generan sus documentos.
        </p>
      </div>
      <Templates />
      {capabilities.includes('platform:form_template:register') && <FormVersionForm />}
    </section>
  );
}

type Template = FormTemplateListDto['formTemplates'][number];

function Templates() {
  const templates = useQuery(formTemplatesQueryOptions);
  if (templates.isPending) return <p className="text-muted-foreground">Cargando los formatos…</p>;
  if (templates.isError) {
    return (
      <RegulationsLoadProblem title="No se pudieron cargar los formatos." error={templates.error} />
    );
  }
  const { formTemplates, baseForms } = templates.data;
  return (
    <>
      {formTemplates.length === 0 ? (
        <p className="text-muted-foreground">Aún no hay formatos registrados.</p>
      ) : (
        formTemplates.map((template) => <TemplateCard key={template.code} template={template} />)
      )}
      {baseForms.length > 0 && <BaseForms forms={baseForms} />}
    </>
  );
}

function BaseForms({ forms }: { forms: FormTemplateListDto['baseForms'] }) {
  const titleId = useId();
  const download = useMutation({
    mutationFn: downloadBaseForm,
    onSuccess: (file, code) => {
      saveFile(file, `${code} - formato base.docx`);
    },
  });
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 id={titleId} className="text-lg font-semibold">
        Formatos base
      </h2>
      <p className="text-sm text-muted-foreground">
        Los que la app llena sola. Mientras no subas el tuyo, sale el base. Descárgalo para ver los
        marcadores, ponlos en el formato de tu entidad y súbelo.
      </p>
      {forms.map(({ code, title }) => (
        <Button
          key={code}
          variant="outline"
          size="sm"
          className="self-start"
          disabled={download.isPending}
          onClick={() => {
            download.mutate(code);
          }}
        >
          Descargar formato base de {code} · {title}
        </Button>
      ))}
      {download.isError && <FormTemplateProblem error={download.error} />}
    </section>
  );
}

function TemplateCard({ template }: { template: Template }) {
  const { capabilities } = useActor();
  const titleId = useId();
  const [adding, setAdding] = useState(false);
  const { code, title, versions } = template;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 id={titleId} className="text-lg font-semibold">
        {code} · {title}
      </h2>
      <ul className="flex flex-col divide-y">
        {versions.map((version) => (
          <Version key={version.versionId} version={version} versions={versions} />
        ))}
      </ul>
      {capabilities.includes('platform:form_template:register') && (
        <>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              setAdding((open) => !open);
            }}
          >
            {adding ? 'Cerrar' : 'Nueva versión'}
          </Button>
          {adding && <FormVersionForm template={{ code, title }} />}
        </>
      )}
    </section>
  );
}

const statusNames: Record<FormVersionDto['status'], string> = {
  effective: 'Vigente',
  scheduled: 'Programada',
  superseded: 'Reemplazada',
  annulled: 'Anulada',
};

// The versions come newest first, and only the newest live one can be annulled.
function afterAnnulling(annulled: FormVersionDto, versions: readonly FormVersionDto[]): string {
  const left = versions.filter(
    ({ versionId, status }) => versionId !== annulled.versionId && status !== 'annulled',
  );
  const next = left.find(({ status }) => status !== 'scheduled');
  return next
    ? `Quedará rigiendo la versión ${next.formVersion}.`
    : 'El formato quedará sin versión vigente hasta que registres otra.';
}

function Version({ version, versions }: { version: FormVersionDto; versions: FormVersionDto[] }) {
  const { capabilities } = useActor();
  const queryClient = useQueryClient();
  const { versionId, formVersion, status, effectiveFrom, annulment } = version;
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">
          Versión {formVersion} · {statusNames[status]}
        </span>
        <span className="text-sm text-muted-foreground">
          Rige desde el {formatDay(effectiveFrom)}.
          {version.registeredBy && ` La registró ${version.registeredBy}.`}
          {version.sourceFile && ` Archivo: ${version.sourceFile}.`}
        </span>
        {annulment && (
          <span className="text-sm">
            La anuló {annulment.annulledBy}: {annulment.note}
          </span>
        )}
      </div>
      {version.annullable && capabilities.includes('platform:form_template:annul') && (
        <DecisionDialog
          action={`Anular la versión ${formVersion}`}
          title={`Anular la versión ${formVersion}`}
          warning={`Úsalo si la versión se subió por error. ${afterAnnulling(version, versions)} La versión anulada sigue en el historial.`}
          submitLabel="Anular versión"
          problem={FormTemplateProblem}
          decide={({ note }) => annulFormVersion(versionId, note)}
          onDecided={() =>
            queryClient.invalidateQueries({ queryKey: formTemplatesQueryOptions.queryKey })
          }
        />
      )}
    </li>
  );
}
