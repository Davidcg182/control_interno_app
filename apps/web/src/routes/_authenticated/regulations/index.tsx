import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { useActor } from '@/api/session';
import { CorpusAdministration } from '@/components/corpus-administration';
import { EntityRegulations } from '@/components/entity-regulations';
import { NoAccess } from '@/components/no-access';

export const Route = createFileRoute('/_authenticated/regulations/')({
  // The code of a norm whose text in force just changed.
  validateSearch: z.object({ recalibrate: z.string().max(40).optional().catch(undefined) }),
  component: RegulationsPage,
});

function RegulationsPage() {
  const { modules, capabilities } = useActor();
  const { recalibrate } = Route.useSearch();
  if (!modules.includes('regulations')) return <NoAccess />;
  const administers = capabilities.includes('regulations:source:read');
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Normas</h1>
        <p className="text-muted-foreground">
          Las leyes, decretos y guías que todas las entidades pueden usar en sus auditorías.
        </p>
      </div>
      {administers ? <CorpusAdministration recalibrate={recalibrate} /> : <EntityRegulations />}
    </section>
  );
}
