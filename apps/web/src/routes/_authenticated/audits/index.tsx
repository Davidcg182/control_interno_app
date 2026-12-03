import { createFileRoute } from '@tanstack/react-router';
import { useActor } from '@/api/session';
import { NoAccess } from '@/components/no-access';

export const Route = createFileRoute('/_authenticated/audits/')({ component: AuditsPage });

function AuditsPage() {
  const { modules } = useActor();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Auditorías</h1>
      <p className="text-muted-foreground">Aquí llegarán tus auditorías.</p>
    </section>
  );
}
