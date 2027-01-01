import {
  type AuditPlanDto,
  maxSignedPlanDocumentBytes,
  type PlanDocumentDto,
  planReasonLimits,
} from '@app/audits/contracts';
import { useMutation } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import {
  addSignedPlanDocument,
  downloadPlanDocument,
  formatAuditMoment,
  startPlanVersion,
} from '@/api/audits';
import { fileIdentity } from '@/api/uploads';
import { useAttemptKey } from '@/api/use-attempt-key';
import { AuditPlanProblem, isOutdated } from '@/components/audit-plan-problem';
import { DecisionDialog } from '@/components/decision-dialog';
import { FileField } from '@/components/file-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { signerList } from '@/lib/plan-signers';
import { saveFile } from '@/lib/save-file';

const whoAndWhen = ({ displayName, at }: { displayName: string | null; at: string }) =>
  `${displayName ?? 'usuario deshabilitado'} el ${formatAuditMoment(at)}`;

interface ApprovedPlanProps {
  auditId: string;
  title: string;
  plan: AuditPlanDto;
  approval: NonNullable<AuditPlanDto['approval']>;
  onDone: () => Promise<unknown>;
  onOutdated: (error: Error) => Promise<unknown>;
}

export function ApprovedPlan({
  auditId,
  title,
  plan: { planId, version, canManage },
  approval,
  onDone,
  onOutdated,
}: ApprovedPlanProps) {
  const { pendingSignatures, documents } = approval;
  // Reading the plan again may take the dialog away, so what happened is said outside it.
  const startVersion = async (reason: string, key: string) => {
    try {
      await startPlanVersion(auditId, reason, key);
    } catch (error) {
      if (error instanceof Error && isOutdated(error)) await onOutdated(error);
      throw error;
    }
  };
  return (
    <>
      <p>
        Versión {version}, aprobada por {whoAndWhen(approval)}
      </p>
      {pendingSignatures.length > 0 && (
        <Alert>
          <AlertDescription>
            <p>Falta la firma {signerList(pendingSignatures)}.</p>
            {canManage && <p>Descarga el PDF, hazlo firmar y sube el documento firmado.</p>}
          </AlertDescription>
        </Alert>
      )}
      <PlanDocuments auditId={auditId} title={title} version={version} documents={documents} />
      {canManage && planId && (
        <>
          <SignedDocumentForm
            auditId={auditId}
            planId={planId}
            onDone={onDone}
            onOutdated={onOutdated}
          />
          <div>
            <DecisionDialog
              action="Crear una versión nueva"
              title="Crear una versión nueva del plan"
              warning="La versión actual queda anulada y se conserva con sus documentos. Su contenido pasa a un borrador que puedes cambiar, y los pasos siguientes se pausan hasta que lo apruebes."
              noteMinLength={planReasonLimits.min}
              submitLabel="Crear versión"
              problem={AuditPlanProblem}
              decide={({ note }, key) => startVersion(note, key)}
              onDecided={onDone}
            />
          </div>
        </>
      )}
    </>
  );
}

function SignedDocumentForm({
  auditId,
  planId,
  onDone,
  onOutdated,
}: Pick<ApprovedPlanProps, 'auditId' | 'onDone' | 'onOutdated'> & { planId: string }) {
  const confirmId = useId();
  const attempt = useAttemptKey();
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // A new round empties the file field.
  const [round, setRound] = useState(0);
  const tooLarge = file !== null && file.size > maxSignedPlanDocumentBytes;
  const upload = useMutation({
    mutationFn: (chosen: File) =>
      addSignedPlanDocument(
        auditId,
        planId,
        chosen,
        attempt.keyFor([planId, fileIdentity(chosen)]),
      ),
    onSuccess: async () => {
      attempt.reset();
      setFile(null);
      setConfirmed(false);
      setRound((n) => n + 1);
      await onDone();
    },
    onError: async (error) => {
      if (isOutdated(error)) await onOutdated(error);
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (file) upload.mutate(file);
  };
  return (
    <form className="flex flex-col gap-3 rounded-lg border p-4" onSubmit={onSubmit}>
      <FileField
        key={round}
        label="Documento firmado (.pdf)"
        hint="Puedes subirlo de nuevo para corregir una firma: los anteriores se conservan."
        extension=".pdf"
        onChange={(chosen) => {
          upload.reset();
          setConfirmed(false);
          setFile(chosen);
        }}
      />
      {tooLarge && (
        <p role="alert" className="text-sm text-destructive">
          El archivo es demasiado grande. El máximo es 20 MB.
        </p>
      )}
      <div className="flex items-start gap-2">
        <input
          id={confirmId}
          type="checkbox"
          className="mt-0.5"
          checked={confirmed}
          onChange={(event) => {
            setConfirmed(event.target.checked);
          }}
        />
        <Label htmlFor={confirmId} className="leading-normal">
          Es este mismo plan y trae las dos firmas: la del auditor líder y la del líder del proceso.
        </Label>
      </div>
      {upload.isError && !isOutdated(upload.error) && <AuditPlanProblem error={upload.error} />}
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        disabled={!file || tooLarge || !confirmed || upload.isPending}
      >
        {upload.isPending ? 'Subiendo…' : 'Subir documento firmado'}
      </Button>
    </form>
  );
}

const kindNames: Record<PlanDocumentDto['kind'], string> = {
  approved: 'Documento aprobado',
  signed: 'Documento firmado',
};

function PlanDocuments({
  auditId,
  title,
  version,
  documents,
}: {
  auditId: string;
  title: string;
  version: number;
  documents: PlanDocumentDto[];
}) {
  const download = useMutation({
    mutationFn: ({ id }: PlanDocumentDto) => downloadPlanDocument(auditId, id),
    onSuccess: (file, { kind }) => {
      const suffix = kind === 'signed' ? ' firmado' : '';
      saveFile(file, `FO-EM-03 - ${title} - versión ${String(version)}${suffix}.pdf`);
    },
  });
  return (
    <>
      <ul
        aria-label={`Documentos de la versión ${String(version)}`}
        className="flex flex-col divide-y rounded-lg border px-4"
      >
        {documents.map((document) => {
          const name = `${kindNames[document.kind]}, ${whoAndWhen(document)}`;
          return (
            <li key={document.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{kindNames[document.kind]}</p>
                <p className="text-sm text-muted-foreground">{whoAndWhen(document)}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Descargar PDF: ${name}`}
                disabled={download.isPending}
                onClick={() => {
                  download.mutate(document);
                }}
              >
                Descargar PDF
              </Button>
            </li>
          );
        })}
      </ul>
      {download.isError && <AuditPlanProblem error={download.error} />}
    </>
  );
}

export function PreviousPlanVersions({
  auditId,
  title,
  versions,
}: {
  auditId: string;
  title: string;
  versions: AuditPlanDto['previousVersions'];
}) {
  const headingId = useId();
  return (
    <section className="flex max-w-xl flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        Versiones anteriores
      </h2>
      <ul aria-labelledby={headingId} className="flex flex-col gap-4">
        {versions.map(({ planId, version, annulment, documents }) => (
          <li key={planId} className="flex flex-col gap-2">
            <div className="text-sm">
              <p>
                Versión {version}, anulada por {whoAndWhen(annulment)}
              </p>
              <p>Motivo: {annulment.reason}</p>
            </div>
            <PlanDocuments
              auditId={auditId}
              title={title}
              version={version}
              documents={documents}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
