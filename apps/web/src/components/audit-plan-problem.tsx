import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';

const messages: Record<string, string> = {
  plan_changed:
    'No se hizo: el plan o sus normas cambiaron mientras tanto. Ya ves lo último: revísalo e intenta de nuevo.',
  plan_approved: 'El plan ya estaba aprobado. Las firmas que dibujaste no se guardaron.',
  plan_incomplete: 'No se aprobó. Faltan datos del plan. Complétalos, guarda y aprueba de nuevo.',
  regulations_required: 'No se aprobó: la auditoría ya no tiene normas.',
  official_form_required:
    'No se aprobó: tu entidad ya no tiene un formato oficial vigente para el plan.',
  signature_not_in_form:
    'No se aprobó: el formato cambió y ya no tiene una de las firmas. Intenta de nuevo.',
  signature_empty:
    'No se aprobó: una de las firmas casi no tiene trazo. Bórrala y dibújala de nuevo.',
  pdf_unavailable:
    'No se aprobó: no se pudo generar el PDF. Tus firmas siguen aquí: intenta de nuevo en un momento.',
  reader_busy:
    'No se aprobó: el sistema está preparando otro documento. Tus firmas siguen aquí: intenta de nuevo en un minuto.',
  plan_not_approved: 'El plan ya no está aprobado: otra persona creó una versión nueva.',
  plan_annulled: 'No se subió: otra persona creó una versión nueva del plan.',
  not_a_pdf: 'No se subió: el archivo no es un PDF.',
  unsupported_media_type: 'No se subió: el archivo no es un PDF.',
  payload_too_large: 'No se subió: el archivo es demasiado grande. El máximo es 20 MB.',
  validation_failed: 'Escribe un motivo de al menos 10 caracteres.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
  forbidden: 'Ya no puedes hacerlo: solo el Jefe y el auditor líder.',
  not_found: 'Ya no tienes acceso a esta auditoría.',
  unauthenticated: 'Tu sesión terminó. Vuelve a entrar.',
};

// What was on the screen is no longer so: each of these also reads the plan again.
const outdated = new Set([
  'plan_changed',
  'plan_approved',
  'plan_incomplete',
  'regulations_required',
  'official_form_required',
  'signature_not_in_form',
  'plan_not_approved',
  'plan_annulled',
  'forbidden',
  'not_found',
]);

export const isOutdated = (error: Error) => error instanceof ApiProblem && outdated.has(error.code);

export function AuditPlanProblem({ error }: { error: Error }) {
  const problem = error instanceof ApiProblem ? error : null;
  const known = problem && messages[problem.code];
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {known ??
          `No se pudo completar la acción. Intenta de nuevo.${problem?.correlationId ? ` Código para soporte: ${problem.correlationId}` : ''}`}
      </AlertDescription>
    </Alert>
  );
}
