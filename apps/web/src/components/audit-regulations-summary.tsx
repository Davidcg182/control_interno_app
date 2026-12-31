import type { AuditRegulationsDto } from '@app/audits/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { auditRegulationsQueryOptions } from '@/api/audits';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

export const noLongerInForce = 'Ya no está vigente';

/** The norms of an audit in its detail, or the warning that they are still missing. */
export function AuditRegulationsSummary({ auditId }: { auditId: string }) {
  const loaded = useQuery(auditRegulationsQueryOptions(auditId));
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Normas</h2>
      {loaded.isPending && <p className="text-muted-foreground">Cargando las normas…</p>}
      {loaded.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las normas de la auditoría."
          error={loaded.error}
        />
      )}
      {loaded.data && <Summary auditId={auditId} {...loaded.data} />}
    </section>
  );
}

function Summary({ auditId, selected, canEdit }: { auditId: string } & AuditRegulationsDto) {
  const missing = selected.length === 0;
  const change = missing ? 'Elegir normas' : 'Cambiar normas';
  return (
    <>
      {missing ? <MissingRegulations /> : <ChosenRegulations selected={selected} />}
      <Button asChild variant="outline" size="sm" className="self-start">
        <Link to="/audits/$auditId/regulations" params={{ auditId }}>
          {canEdit ? change : 'Ver normas'}
        </Link>
      </Button>
    </>
  );
}

export function MissingRegulations() {
  return (
    <Alert>
      <AlertTitle>Faltan las normas</AlertTitle>
      <AlertDescription>Sin ellas no se puede generar el plan de la auditoría.</AlertDescription>
    </Alert>
  );
}

export function ChosenRegulations({ selected }: Pick<AuditRegulationsDto, 'selected'>) {
  return (
    <ul aria-label="Normas de la auditoría" className="flex flex-col gap-2">
      {selected.map(({ code, title }) => (
        <li key={code} className="flex flex-wrap items-baseline gap-x-3">
          <span>{title ?? code}</span>
          {title === null && (
            <span className="text-sm text-muted-foreground">{noLongerInForce}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
