import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';

const messages: Record<string, string> = {
  validation_failed: 'Revisa los datos: el año, el archivo o el motivo no son válidos.',
  not_a_pdf: 'No se subió: el archivo no es un PDF.',
  unsupported_media_type: 'No se subió: el archivo no es un PDF.',
  payload_too_large: 'No se subió: el archivo es demasiado grande. El máximo es 20 MB.',
  not_latest:
    'Solo se puede anular la última versión del año, y otra persona subió una. Recarga la página.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
  forbidden: 'Ya no puedes hacerlo: solo el Jefe de Control.',
  not_found: 'Esa versión ya no está disponible. Recarga la página.',
  unauthenticated: 'Tu sesión terminó. Vuelve a entrar.',
};

export function AnnualAuditPlanProblem({ error }: { error: Error }) {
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
