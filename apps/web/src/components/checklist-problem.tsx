import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';

const messages: Record<string, string> = {
  checklist_locked:
    'No se guardó: el plan se está cambiando y la lista está en pausa. Copia lo que escribiste si vas a salir.',
  checklist_item_changed: 'No se hizo: la lista cambió mientras tanto. Ya ves lo último.',
  criterion_not_in_plan:
    'No se guardó: ese criterio ya no está en el plan. Elige otro y guarda de nuevo.',
  too_many_checklist_items: 'No se guardó: la lista ya tiene 200 preguntas, que es el máximo.',
  validation_failed: 'No se guardó: la pregunta tiene un carácter que no se puede guardar.',
  forbidden: 'Ya no puedes cambiar esta lista.',
  not_found:
    'No se guardó: alguien quitó esta pregunta, o ya no tienes acceso a la auditoría. Copia lo que escribiste si lo necesitas.',
  unauthenticated: 'Tu sesión terminó. Copia lo que escribiste antes de volver a entrar.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
};

// What was on the screen is no longer so: each of these also reads the checklist again.
const outdated = new Set([
  'checklist_locked',
  'checklist_item_changed',
  'criterion_not_in_plan',
  'forbidden',
  'not_found',
]);

export const isChecklistOutdated = (error: Error) =>
  error instanceof ApiProblem && outdated.has(error.code);

export const isItemChanged = (error: Error) =>
  error instanceof ApiProblem && error.code === 'checklist_item_changed';

export function ChecklistProblem({ error }: { error: Error }) {
  const problem = error instanceof ApiProblem ? error : null;
  const known = problem && messages[problem.code];
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {known ??
          `No se pudo guardar. Revisa la conexión e intenta de nuevo.${problem?.correlationId ? ` Código para soporte: ${problem.correlationId}` : ''}`}
      </AlertDescription>
    </Alert>
  );
}
