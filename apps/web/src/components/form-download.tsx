import type { AuditFormOutputDto, ChecklistFormDto } from '@app/audits/contracts';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { saveFile } from '@/lib/save-file';

const outputs: { output: AuditFormOutputDto; name: string }[] = [
  { output: 'docx', name: 'Word' },
  { output: 'pdf', name: 'PDF' },
];

interface FormDownloadProps {
  heading: string;
  code: string;
  auditTitle: string;
  // Until it is read, nothing is said about it.
  form: ChecklistFormDto | undefined;
  // Why it cannot be downloaded now, told to the person; without it, it can.
  blocked?: ReactNode;
  // What only this document may answer.
  problems?: Record<string, string>;
  download: (output: AuditFormOutputDto) => Promise<Blob>;
  // The version may have changed since the page was opened.
  onDownloaded: () => Promise<unknown>;
}

/** A form of the audit in Word or PDF, filled with what is saved. */
export function FormDownload({
  heading,
  code,
  auditTitle,
  form,
  blocked,
  problems = {},
  download,
  onDownloaded,
}: FormDownloadProps) {
  const headingId = useId();
  const request = useMutation({
    mutationFn: download,
    onSuccess: (file, output) => {
      saveFile(file, `${code} - ${auditTitle}.${output}`);
      return onDownloaded();
    },
  });
  return (
    <section aria-labelledby={headingId} className="flex max-w-xl flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {heading}
      </h2>
      {blocked && <p className="text-sm">{blocked}</p>}
      {form && <FormInUse code={code} form={form} />}
      <div className="flex flex-wrap gap-2">
        {outputs.map(({ output, name }) => (
          <Button
            key={output}
            variant="outline"
            className="h-11 sm:h-8"
            disabled={request.isPending || !!blocked}
            onClick={() => {
              request.mutate(output);
            }}
          >
            {request.isPending && request.variables === output
              ? `Preparando el ${name}…`
              : `Descargar ${name}`}
          </Button>
        ))}
      </div>
      {request.isError && (
        <DownloadProblem error={request.error} messages={{ ...commonProblems, ...problems }} />
      )}
    </section>
  );
}

function FormInUse({
  code,
  form: { source, formVersion },
}: {
  code: string;
  form: ChecklistFormDto;
}) {
  return source === 'official' ? (
    <p className="text-sm text-muted-foreground">Formato oficial, versión {formVersion}.</p>
  ) : (
    <Alert>
      <AlertDescription>
        Formato provisional: tu entidad aún no ha cargado su {code}.
      </AlertDescription>
    </Alert>
  );
}

const commonProblems: Record<string, string> = {
  pdf_unavailable:
    'El PDF no está disponible en este momento. Descarga el Word o intenta más tarde.',
  reader_busy: 'El sistema está preparando otro documento. Intenta de nuevo en un minuto.',
  rate_limited: 'Demasiadas descargas seguidas. Espera un minuto.',
  not_found: 'Ya no tienes acceso a esta auditoría.',
};

function DownloadProblem({ error, messages }: { error: Error; messages: Record<string, string> }) {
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
