import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { auditQueryOptions, auditRoleLabel, auditTypeLabels, formatAuditDate } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { AuditParticipants } from '@/components/audit-participants';
import { AuditPlanDownload } from '@/components/audit-plan-download';
import { AuditRegulationsSummary } from '@/components/audit-regulations-summary';
import { AuditTimeline } from '@/components/audit-timeline';
import { NoAccess } from '@/components/no-access';
import { ReminderDialog } from '@/components/reminder-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export const Route = createFileRoute('/_authenticated/audits/$auditId')({
  component: AuditPage,
});

function AuditPage() {
  const { modules } = useActor();
  const { auditId } = Route.useParams();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <Link to="/audits" className="text-sm text-muted-foreground hover:underline">
        ← Auditorías
      </Link>
      <AuditDetail auditId={auditId} />
    </section>
  );
}

function AuditDetail({ auditId }: { auditId: string }) {
  const audit = useQuery(auditQueryOptions(auditId));
  if (audit.isPending) return <p className="text-muted-foreground">Cargando auditoría…</p>;
  if (audit.isError) {
    const problem = audit.error instanceof ApiProblem ? audit.error : null;
    // Another entity's audit, one the actor is not part of and a missing one all answer 404.
    if (problem?.status === 404) {
      return <p className="text-muted-foreground">No encontramos esta auditoría.</p>;
    }
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudo cargar la auditoría.</AlertTitle>
        {problem?.correlationId && (
          <AlertDescription>Código para soporte: {problem.correlationId}</AlertDescription>
        )}
      </Alert>
    );
  }
  const { title, type, role, createdAt, canAssignLead, steps } = audit.data;
  return (
    <article className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="text-muted-foreground">Tipo</dt>
        <dd>{auditTypeLabels[type]}</dd>
        <dt className="text-muted-foreground">Tu papel</dt>
        <dd>{auditRoleLabel(role)}</dd>
        <dt className="text-muted-foreground">Creada</dt>
        <dd>{formatAuditDate(createdAt)}</dd>
      </dl>
      <ReminderDialog subject={{ subjectType: 'audit', subjectId: auditId }} />
      <AuditTimeline steps={steps} />
      <AuditPlanDownload auditId={auditId} title={title} />
      <AuditRegulationsSummary auditId={auditId} />
      <AuditParticipants auditId={auditId} canAssignLead={canAssignLead} />
    </article>
  );
}
