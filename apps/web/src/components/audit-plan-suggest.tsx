import type { AuditPlanContentDto, PlanSuggestionsDto } from '@app/audits/contracts';
import { ApiProblem } from '@/api/client';
import type { PlanSuggestions } from '@/api/use-plan-suggestions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

const messages: Record<string, string> = {
  assistant_busy: 'El asistente no respondió. Tu plan sigue igual. Intenta de nuevo en un momento.',
  service_limit_reached:
    'El asistente no está disponible por ahora. Tu plan sigue igual. Comunícate con soporte.',
  suggestions_daily_limit:
    'Esta auditoría ya usó sus 5 propuestas de hoy. Mañana puedes pedir otra.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
  suggestions_need_plan_data:
    'Al plan guardado le faltan las normas, el objetivo o el alcance. Revísalo y guarda.',
  plan_approved: 'El plan ya está aprobado y no se puede cambiar.',
  forbidden: 'Ya no puedes editar este plan: solo lo editan el Jefe y el auditor líder.',
  not_found: 'Ya no tienes acceso a esta auditoría.',
  unauthenticated: 'Tu sesión terminó. Copia lo que escribiste antes de volver a entrar.',
};

const list = new Intl.ListFormat('es', { type: 'conjunction' });

interface AuditPlanSuggestProps {
  content: AuditPlanContentDto;
  // Undefined while the norms load.
  hasNorms: boolean | undefined;
  unsaved: boolean;
  suggestions: PlanSuggestions;
  nameOfNorm: (code: string) => string;
}

export function AuditPlanSuggest({
  content,
  hasNorms,
  unsaved,
  suggestions: { ask, onBackup, data },
  nameOfNorm,
}: AuditPlanSuggestProps) {
  const missing = [
    ...(hasNorms === false ? ['las normas de la auditoría'] : []),
    ...(content.objective.trim() === '' ? ['el objetivo'] : []),
    ...(content.scope.trim() === '' ? ['el alcance'] : []),
  ];
  const ready = hasNorms === true && missing.length === 0 && !unsaved;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed p-4">
      <p className="text-sm">
        La IA puede proponer los recursos, los riesgos y los criterios a partir del objetivo, el
        alcance y las normas. Nada entra al plan hasta que lo aceptes y guardes.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={!ready || ask.isPending}
        onClick={() => {
          ask.mutate();
        }}
      >
        {ask.isPending ? 'Pidiendo…' : 'Sugerir con IA'}
      </Button>
      {missing.length > 0 && (
        <p className="text-sm text-muted-foreground">Primero completa {list.format(missing)}.</p>
      )}
      {missing.length === 0 && unsaved && !ask.isPending && (
        <p className="text-sm text-muted-foreground">
          Guarda el plan para pedir sugerencias: parten de lo que está guardado.
        </p>
      )}
      <div role="status" className="text-sm text-muted-foreground">
        {ask.isPending && (
          <p>
            {onBackup
              ? 'El asistente principal agotó su cupo. Seguimos con la versión gratuita: puede tardar más de un minuto. Puedes seguir escribiendo.'
              : 'Esto toma un momento. Puedes seguir escribiendo.'}
          </p>
        )}
        {data && !ask.isPending && <Summary {...data} nameOfNorm={nameOfNorm} />}
      </div>
      {ask.isError && <AskProblem error={ask.error} />}
    </div>
  );
}

function Summary({
  uncoveredCodes,
  discarded,
  nameOfNorm,
}: PlanSuggestionsDto & Pick<AuditPlanSuggestProps, 'nameOfNorm'>) {
  return (
    <>
      {uncoveredCodes.length > 0 && (
        <p>
          La IA no encontró un artículo aplicable en: {list.format(uncoveredCodes.map(nameOfNorm))}.
        </p>
      )}
      {discarded > 0 && (
        <p>
          {discarded === 1
            ? 'Se descartó 1 sugerencia'
            : `Se descartaron ${String(discarded)} sugerencias`}{' '}
          porque no se pudo comprobar su fuente.
        </p>
      )}
    </>
  );
}

function AskProblem({ error }: { error: Error }) {
  const { code, correlationId } = error instanceof ApiProblem ? error : {};
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {(code && messages[code]) ??
          `No se pudieron pedir las sugerencias. Intenta de nuevo.${correlationId ? ` Código para soporte: ${correlationId}` : ''}`}
      </AlertDescription>
    </Alert>
  );
}
