import { createFileRoute, Link } from '@tanstack/react-router';
import { useActor } from '@/api/session';
import { AnnualAuditPlans } from '@/components/annual-audit-plans';
import { NoAccess } from '@/components/no-access';

export const Route = createFileRoute('/_authenticated/audits/annual-plans')({
  component: AnnualAuditPlansPage,
});

function AnnualAuditPlansPage() {
  const { modules, capabilities } = useActor();
  if (!modules.includes('audits') || !capabilities.includes('audits:annual_plan:read')) {
    return <NoAccess />;
  }
  return (
    <div className="flex flex-col gap-6">
      <Link to="/audits" className="text-sm text-muted-foreground hover:underline">
        ← Auditorías
      </Link>
      <AnnualAuditPlans />
    </div>
  );
}
