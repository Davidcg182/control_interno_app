import type { AuditPlanFormDto, AuditPlanOutputDto } from '@app/audits/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { auditPlanFormQueryOptions, downloadAuditPlan } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { saveFile } from '@/lib/save-file';

const outputs: { output: AuditPlanOutputDto; name: string }[] = [
  { output: 'docx', name: 'Word' },
  { output: 'pdf', name: 'PDF' },
];

interface AuditPlanDownloadProps {
  auditId: string;
  title: string;
  missingNorms: boolean;
  // The document has what is saved, which is not what is on the screen.
  unsaved: boolean;
}

/** The FO-EM-03 of the audit with the plan as it is saved, for whoever sees the audit. */
export function AuditPlanDownload({
  auditId,
  title,
  missingNorms,
  unsaved,
}: AuditPlanDownloadProps) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const form = useQuery(auditPlanFormQueryOptions(auditId));
  const download = useMutation({
    mutationFn: (output: AuditPlanOutputDto) => downloadAuditPlan(auditId, output),
    onSuccess: (file, output) => {
      saveFile(file, `FO-EM-03 - ${title}.${output}`);
      // The version may have changed since this page was opened.
      return queryClient.invalidateQueries(auditPlanFormQueryOptions(auditId));
    },
  });
  return (
    <section aria-labelledby={headingId} className="flex max-w-xl flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        Documento del plan
      </h2>
      {missingNorms && (
        <p className="text-sm">
          Elige al menos una norma para descargar el plan.{' '}
          <Link to="/audits/$auditId/regulations" params={{ auditId }} className="underline">
            Elegir normas
          </Link>
        </p>
      )}
      {!missingNorms && unsaved && (
        <p className="text-sm">Guarda los cambios para descargar el plan.</p>
      )}
      {form.data && <FormInUse form={form.data} />}
      <div className="flex flex-wrap gap-2">
        {outputs.map(({ output, name }) => (
          <Button
            key={output}
            variant="outline"
            disabled={download.isPending || missingNorms || unsaved}
            onClick={() => {
              download.mutate(output);
            }}
          >
            {download.isPending && download.variables === output
              ? `Preparando el ${name}…`
              : `Descargar ${name}`}
          </Button>
        ))}
      </div>
      {download.isError && <DownloadProblem error={download.error} />}
    </section>
  );
}

function FormInUse({ form: { source, formVersion } }: { form: AuditPlanFormDto }) {
  return source === 'official' ? (
    <p className="text-sm text-muted-foreground">Formato oficial, versión {formVersion}.</p>
  ) : (
    <Alert>
      <AlertDescription>
        Formato provisional: tu entidad aún no ha cargado su FO-EM-03.
      </AlertDescription>
    </Alert>
  );
}

const messages: Record<string, string> = {
  pdf_unavailable:
    'El PDF no está disponible en este momento. Descarga el Word o intenta más tarde.',
  regulations_required: 'La auditoría ya no tiene normas. Elige al menos una e intenta de nuevo.',
  reader_busy: 'El sistema está preparando otro documento. Intenta de nuevo en un minuto.',
  rate_limited: 'Demasiadas descargas seguidas. Espera un minuto.',
  plan_approved: 'El plan ya se aprobó. Recarga la página para descargar el documento aprobado.',
  not_found: 'Ya no tienes acceso a esta auditoría.',
};

function DownloadProblem({ error }: { error: Error }) {
  const problem = error instanceof ApiProblem ? error : null;
  const known = problem && messages[problem.code];
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {known ??
          `No se pudo preparar el documento. Intenta de nuevo.${problem?.correlationId ? ` Código para soporte: ${problem.correlationId}` : ''}`}
      </AlertDescription>
    </Alert>
  );
}
