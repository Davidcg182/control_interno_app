import type { PendingRegulationRequestDto } from '@app/regulations/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatMoment, pendingRequestsQueryOptions, resolveRequest } from '@/api/regulations';
import { RegulationDecisionDialog } from '@/components/regulation-decision-dialog';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { requestText } from '@/components/request-text';

const answers = [
  {
    action: 'Atendida',
    outcome: 'fulfilled',
    warning:
      'La entidad verá tu respuesta. Responder no cambia la norma: cárgala, apruébala o retírala antes.',
  },
  { action: 'Rechazar', outcome: 'rejected', warning: 'La entidad verá tu respuesta.' },
] as const;

/** What the entities ask, before what awaits a review: it usually starts a load. */
export function PendingRequests() {
  const pending = useQuery(pendingRequestsQueryOptions);
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Solicitudes pendientes</h2>
      {pending.isPending && <p className="text-muted-foreground">Cargando las solicitudes…</p>}
      {pending.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las solicitudes."
          error={pending.error}
        />
      )}
      {pending.data?.requests.length === 0 && (
        <p className="text-muted-foreground">No hay solicitudes pendientes.</p>
      )}
      {pending.data && pending.data.requests.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border px-4">
          {pending.data.requests.map((request) => (
            <PendingRequest key={request.id} request={request} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PendingRequest({ request }: { request: PendingRegulationRequestDto }) {
  const queryClient = useQueryClient();
  const { entityName, norm } = request;
  return (
    <li
      aria-label={`${norm}, ${entityName}`}
      className="flex flex-wrap items-start justify-between gap-4 py-3"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">{norm}</span>
        <span className="text-sm">
          {entityName} · {requestText(request)}
        </span>
        <span className="text-sm text-muted-foreground">
          Enviada el {formatMoment(request.requestedAt)}: {request.reason}
        </span>
      </div>
      <div className="flex gap-2">
        {answers.map(({ action, outcome, warning }) => (
          <RegulationDecisionDialog
            key={outcome}
            action={action}
            title={`Responder a ${entityName}: ${norm}`}
            warning={warning}
            noteLabel="Respuesta"
            submitLabel="Enviar respuesta"
            decide={({ note }) => resolveRequest(request, { outcome, response: note })}
            onDecided={() =>
              queryClient.invalidateQueries({ queryKey: pendingRequestsQueryOptions.queryKey })
            }
          />
        ))}
      </div>
    </li>
  );
}
