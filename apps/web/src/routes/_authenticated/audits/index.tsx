import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  currentStepLabel,
  auditRoleLabel,
  auditsQueryOptions,
  auditTypeLabels,
  formatAuditDate,
} from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { NoAccess } from '@/components/no-access';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const Route = createFileRoute('/_authenticated/audits/')({ component: AuditsPage });

function AuditsPage() {
  const { modules, capabilities } = useActor();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Auditorías</h1>
        {/* Hiding a button is not the barrier: the API checks each capability. */}
        <div className="flex flex-wrap gap-2">
          {capabilities.includes('audits:annual_plan:read') && (
            <Button asChild variant="outline">
              <Link to="/audits/annual-plans">Plan anual</Link>
            </Button>
          )}
          {capabilities.includes('audits:audit:create') && (
            <Button asChild>
              <Link to="/audits/new">Nueva auditoría</Link>
            </Button>
          )}
        </div>
      </header>
      <AuditList />
    </section>
  );
}

function AuditList() {
  const audits = useQuery(auditsQueryOptions);
  if (audits.isPending) return <p className="text-muted-foreground">Cargando auditorías…</p>;
  if (audits.isError) {
    const correlationId = audits.error instanceof ApiProblem ? audits.error.correlationId : null;
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudieron cargar tus auditorías.</AlertTitle>
        {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      </Alert>
    );
  }
  if (audits.data.audits.length === 0) {
    return <p className="text-muted-foreground">Aún no tienes auditorías.</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {audits.data.audits.map((audit) => (
        <li key={audit.id}>
          <Link to="/audits/$auditId" params={{ auditId: audit.id }}>
            <Card className="transition-colors hover:bg-muted">
              <CardHeader>
                <CardTitle>{audit.title}</CardTitle>
                <CardDescription className="flex flex-wrap gap-x-3">
                  <span>{currentStepLabel(audit.steps)}</span>
                  <span>{auditTypeLabels[audit.type]}</span>
                  <span>{auditRoleLabel(audit.role)}</span>
                  <span>{formatAuditDate(audit.createdAt)}</span>
                </CardDescription>
              </CardHeader>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}
