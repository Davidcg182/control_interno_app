import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { auditRegulationsQueryOptions } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { AuditRegulationsForm } from '@/components/audit-regulations-form';
import { ChosenRegulations, MissingRegulations } from '@/components/audit-regulations-summary';
import { NoAccess } from '@/components/no-access';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/_authenticated/audits_/$auditId/regulations')({
  component: AuditRegulationsPage,
});

function AuditRegulationsPage() {
  const { modules } = useActor();
  const { auditId } = Route.useParams();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Normas de la auditoría</h1>
        <p className="text-muted-foreground">
          Las normas contra las que se revisa el proceso. Se eligen completas; los artículos se
          precisan en el plan.
        </p>
      </div>
      <Regulations auditId={auditId} />
    </section>
  );
}

function Regulations({ auditId }: { auditId: string }) {
  const loaded = useQuery(auditRegulationsQueryOptions(auditId));
  if (loaded.isPending) return <p className="text-muted-foreground">Cargando las normas…</p>;
  if (loaded.data === undefined) {
    // Another entity's audit, one the actor is not part of and a missing one all answer 404.
    if (loaded.error instanceof ApiProblem && loaded.error.status === 404) {
      return <p className="text-muted-foreground">No encontramos esta auditoría.</p>;
    }
    return (
      <RegulationsLoadProblem
        title="No se pudieron cargar las normas de la auditoría."
        error={loaded.error}
      />
    );
  }
  if (loaded.data.canEdit) {
    return <AuditRegulationsForm auditId={auditId} regulations={loaded.data} />;
  }
  const { selected, planApproved } = loaded.data;
  return (
    <>
      {planApproved && (
        <p>
          El plan ya está aprobado, así que sus normas no se cambian. Para cambiarlas, primero hay
          que crear una versión nueva del plan.
        </p>
      )}
      {selected.length === 0 ? <MissingRegulations /> : <ChosenRegulations selected={selected} />}
      <Button asChild variant="outline" className="self-start">
        <Link to="/audits/$auditId" params={{ auditId }}>
          Volver a la auditoría
        </Link>
      </Button>
    </>
  );
}
