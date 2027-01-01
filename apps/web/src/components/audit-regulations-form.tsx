import type { AuditRegulationsDto, ChangeAuditRegulationsRequestDto } from '@app/audits/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type SubmitEvent, useId, useState } from 'react';
import { auditRegulationsQueryOptions, changeAuditRegulations } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { noLongerInForce } from '@/components/audit-regulations-summary';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

// The list on screen was out of date: each of these also reads it again.
const outdated: Record<string, string> = {
  unknown_regulation_codes:
    'Una de las normas ya no está vigente. Actualizamos la lista: revísala y guarda de nuevo.',
  regulation_not_removable:
    'No puedes quitar una norma que agregó otra persona. Actualizamos la lista: revísala y guarda de nuevo.',
  regulation_in_use:
    'Una de las normas que quitaste se usa en un criterio del plan. Actualizamos la lista: revísala y guarda de nuevo.',
  regulations_required:
    'La auditoría debe conservar al menos una norma. Actualizamos la lista: revísala y guarda de nuevo.',
  // Once read again, the page says why they are locked.
  plan_approved: 'El plan ya está aprobado: sus normas no se cambian.',
};

const outdatedMessage = (error: Error) =>
  error instanceof ApiProblem ? outdated[error.code] : undefined;

interface Row {
  code: string;
  title: string | null;
  chosen: boolean;
  // Chosen by somebody else: this person cannot remove it.
  ofSomebodyElse: boolean;
  // Nobody removes a norm while a criterion of the plan refers to it.
  usedInCriteria: number[];
}

const listFormat = new Intl.ListFormat('es-CO');

const usedText = (criteria: number[]) =>
  criteria.length === 1
    ? `Usada en el criterio ${String(criteria[0])} del plan`
    : `Usada en los criterios ${listFormat.format(criteria.map(String))} del plan`;

const rowsOf = ({ selected, available }: AuditRegulationsDto): Row[] => {
  const chosen = new Map(selected.map((r) => [r.code, r]));
  return [
    ...selected
      .filter((r) => r.title === null)
      .map(({ code, canRemove, usedInCriteria }) => ({
        code,
        title: null,
        chosen: true,
        ofSomebodyElse: !canRemove,
        usedInCriteria,
      })),
    ...available.map(({ code, title }) => {
      const taken = chosen.get(code);
      return {
        code,
        title,
        chosen: taken !== undefined,
        ofSomebodyElse: taken?.canRemove === false,
        usedInCriteria: taken?.usedInCriteria ?? [],
      };
    }),
  ];
};

export function AuditRegulationsForm({
  auditId,
  regulations,
}: {
  auditId: string;
  regulations: AuditRegulationsDto;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // What the person wants for each norm they touched, not a flip of what was saved: if somebody
  // else saves the same choice meanwhile, reading the list again must not turn it around.
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(new Map());
  const { queryKey } = auditRegulationsQueryOptions(auditId);
  const save = useMutation({
    mutationFn: (changes: ChangeAuditRegulationsRequestDto) =>
      changeAuditRegulations(auditId, changes),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKey, saved);
      await navigate({ to: '/audits/$auditId', params: { auditId } });
    },
    onError: async (error) => {
      if (outdatedMessage(error)) await queryClient.invalidateQueries({ queryKey });
    },
  });

  const rows = rowsOf(regulations).map((row) => {
    const fixed = row.ofSomebodyElse || row.usedInCriteria.length > 0;
    return { ...row, fixed, checked: fixed || (wanted.get(row.code) ?? row.chosen) };
  });
  const add = rows.filter((r) => r.checked && !r.chosen).map((r) => r.code);
  const remove = rows.filter((r) => !r.checked && r.chosen).map((r) => r.code);
  const noneLeft = !rows.some((r) => r.checked);
  const hasChosen = regulations.selected.length > 0;

  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    save.mutate({ add, remove });
  };

  return (
    <form className="flex max-w-3xl flex-col gap-4" onSubmit={onSubmit}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">Aún no hay normas vigentes.</p>
      ) : (
        <ul
          aria-label="Normas para elegir"
          className="flex flex-col divide-y rounded-lg border px-4"
        >
          {rows.map((row) => (
            <RegulationOption
              key={row.code}
              {...row}
              onChange={(checked) => {
                setWanted((current) => new Map(current).set(row.code, checked));
              }}
            />
          ))}
        </ul>
      )}
      <MissingNorm />
      {hasChosen && noneLeft && (
        <p className="text-sm">La auditoría debe tener al menos una norma.</p>
      )}
      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {outdatedMessage(save.error) ?? 'No se pudieron guardar las normas. Intenta de nuevo.'}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={save.isPending || noneLeft || add.length + remove.length === 0}
        >
          Guardar normas
        </Button>
        <Button asChild variant="outline">
          <Link to="/audits/$auditId" params={{ auditId }}>
            {hasChosen ? 'Volver a la auditoría' : 'Elegir después'}
          </Link>
        </Button>
      </div>
    </form>
  );
}

function RegulationOption({
  code,
  title,
  checked,
  fixed,
  ofSomebodyElse,
  usedInCriteria,
  onChange,
}: Row & { checked: boolean; fixed: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <li className="flex items-start gap-3 py-3">
      <input
        id={id}
        type="checkbox"
        className="mt-1"
        aria-describedby={`${id}-notes`}
        checked={checked}
        disabled={fixed}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className="font-medium">
          {title ?? code}
        </label>
        <span id={`${id}-notes`} className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          {title === null ? <span>{noLongerInForce}</span> : <span>{code}</span>}
          {ofSomebodyElse && <span>Solo quien la agregó o el Jefe puede quitarla</span>}
          {usedInCriteria.length > 0 && <span>{usedText(usedInCriteria)}</span>}
        </span>
      </div>
    </li>
  );
}

function MissingNorm() {
  const { capabilities } = useActor();
  return (
    <p className="text-sm text-muted-foreground">
      ¿Falta una norma?{' '}
      {capabilities.includes('regulations:request:create') ? (
        <Link to="/regulations" className="underline">
          Solicítala en «Normas»
        </Link>
      ) : (
        'Pídela al Jefe de Control.'
      )}
    </p>
  );
}
