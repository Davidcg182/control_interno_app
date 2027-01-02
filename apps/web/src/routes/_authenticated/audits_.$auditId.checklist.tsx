import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { auditQueryOptions } from '@/api/audits';
import { checklistQueryOptions } from '@/api/checklists';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { AuditChecklist } from '@/components/audit-checklist';
import { NoAccess } from '@/components/no-access';
import { RegulationsLoadProblem } from '@/components/regulation-problem';

export const Route = createFileRoute('/_authenticated/audits_/$auditId/checklist')({
  component: AuditChecklistPage,
});

function AuditChecklistPage() {
  const { modules } = useActor();
  const { auditId } = Route.useParams();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <Link
        to="/audits/$auditId"
        params={{ auditId }}
        className="self-start py-3 text-sm text-muted-foreground hover:underline sm:py-0"
      >
        ← Auditoría
      </Link>
      <Checklist auditId={auditId} />
    </section>
  );
}

function Checklist({ auditId }: { auditId: string }) {
  const audit = useQuery(auditQueryOptions(auditId));
  const checklist = useQuery(checklistQueryOptions(auditId));
  // Data already on screen stays there if reading it again fails: a question may be half written.
  if (audit.data && checklist.data) {
    return (
      <>
        <div>
          <h1 className="text-2xl font-semibold">Lista de verificación</h1>
          <p className="break-words text-muted-foreground">{audit.data.title} · FO-EM-04</p>
        </div>
        <AuditChecklist
          auditId={auditId}
          title={audit.data.title}
          checklist={checklist.data}
          reading={checklist}
        />
      </>
    );
  }
  const error = checklist.error ?? audit.error;
  if (!error) return <p className="text-muted-foreground">Cargando la lista…</p>;
  // Another entity's audit, one the actor is not part of and a missing one all answer 404.
  if (error instanceof ApiProblem && error.status === 404) {
    return <p className="text-muted-foreground">No encontramos esta auditoría.</p>;
  }
  return <RegulationsLoadProblem title="No se pudo cargar la lista." error={error} />;
}
