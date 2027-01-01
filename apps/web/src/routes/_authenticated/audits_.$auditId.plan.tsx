import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { auditPlanQueryOptions, auditQueryOptions } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { AuditPlanForm } from '@/components/audit-plan-form';
import { NoAccess } from '@/components/no-access';
import { RegulationsLoadProblem } from '@/components/regulation-problem';

export const Route = createFileRoute('/_authenticated/audits_/$auditId/plan')({
  component: AuditPlanPage,
});

function AuditPlanPage() {
  const { modules } = useActor();
  const { auditId } = Route.useParams();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <Link
        to="/audits/$auditId"
        params={{ auditId }}
        className="self-start text-sm text-muted-foreground hover:underline"
      >
        ← Auditoría
      </Link>
      <Plan auditId={auditId} />
    </section>
  );
}

function Plan({ auditId }: { auditId: string }) {
  const audit = useQuery(auditQueryOptions(auditId));
  const plan = useQuery(auditPlanQueryOptions(auditId));
  // Data already on screen stays there if reading it again fails: there may be a draft over it.
  if (audit.data && plan.data) {
    return (
      <>
        <div>
          <h1 className="text-2xl font-semibold">Plan de auditoría</h1>
          <p className="text-muted-foreground">{audit.data.title} · FO-EM-03</p>
        </div>
        <AuditPlanForm auditId={auditId} title={audit.data.title} plan={plan.data} />
      </>
    );
  }
  const error = plan.error ?? audit.error;
  if (!error) return <p className="text-muted-foreground">Cargando el plan…</p>;
  // Another entity's audit, one the actor is not part of and a missing one all answer 404.
  if (error instanceof ApiProblem && error.status === 404) {
    return <p className="text-muted-foreground">No encontramos esta auditoría.</p>;
  }
  return (
    <RegulationsLoadProblem title="No se pudo cargar el plan de la auditoría." error={error} />
  );
}
