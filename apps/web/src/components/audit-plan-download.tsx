import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { auditPlanFormQueryOptions, downloadAuditPlan } from '@/api/audits';
import { FormDownload } from '@/components/form-download';

const problems = {
  regulations_required: 'La auditoría ya no tiene normas. Elige al menos una e intenta de nuevo.',
  plan_approved: 'El plan ya se aprobó. Recarga la página para descargar el documento aprobado.',
};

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
  const queryClient = useQueryClient();
  const form = useQuery(auditPlanFormQueryOptions(auditId));
  const chooseNorms = (
    <>
      Elige al menos una norma para descargar el plan.{' '}
      <Link to="/audits/$auditId/regulations" params={{ auditId }} className="underline">
        Elegir normas
      </Link>
    </>
  );
  return (
    <FormDownload
      heading="Documento del plan"
      code="FO-EM-03"
      auditTitle={title}
      form={form.data}
      blocked={missingNorms ? chooseNorms : unsaved && 'Guarda los cambios para descargar el plan.'}
      problems={problems}
      download={(output) => downloadAuditPlan(auditId, output)}
      onDownloaded={() => queryClient.invalidateQueries(auditPlanFormQueryOptions(auditId))}
    />
  );
}
