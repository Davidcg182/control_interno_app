import type { CorpusSourceOverviewDto } from '@app/regulations/contracts';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ApiProblem } from '@/api/client';
import { formatMoment, regulationsQueryOptions } from '@/api/regulations';
import { useActor } from '@/api/session';
import { AddRegulationForm } from '@/components/add-regulation-form';
import { NoAccess } from '@/components/no-access';
import { RegulationCard } from '@/components/regulation-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export const Route = createFileRoute('/_authenticated/regulations/')({
  component: RegulationsPage,
});

function RegulationsPage() {
  const { modules } = useActor();
  if (!modules.includes('regulations')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Normas</h1>
        <p className="text-muted-foreground">
          Las leyes, decretos y guías que todas las entidades pueden usar en sus auditorías.
        </p>
      </div>
      <Regulations />
    </section>
  );
}

function Regulations() {
  const { capabilities } = useActor();
  const regulations = useQuery(regulationsQueryOptions);
  if (regulations.isPending) return <p className="text-muted-foreground">Cargando las normas…</p>;
  if (regulations.isError) {
    const { error } = regulations;
    const correlationId = error instanceof ApiProblem ? error.correlationId : null;
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudieron cargar las normas.</AlertTitle>
        {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      </Alert>
    );
  }
  const { sources } = regulations.data;
  return (
    <>
      <ToReview sources={sources} />
      {/* Hiding a control is not the barrier: the API checks every capability. */}
      {capabilities.includes('regulations:source:create') && <AddRegulationForm />}
      <h2 className="text-lg font-semibold">Normas registradas</h2>
      {sources.length === 0 ? (
        <p className="text-muted-foreground">Aún no hay normas registradas.</p>
      ) : (
        sources.map((source) => <RegulationCard key={source.code} source={source} />)
      )}
    </>
  );
}

function ToReview({ sources }: { sources: CorpusSourceOverviewDto[] }) {
  const candidates = sources.flatMap((source) =>
    source.candidates.map((candidate) => ({ source, candidate })),
  );
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Por revisar</h2>
      {candidates.length === 0 ? (
        <p className="text-muted-foreground">No hay versiones por revisar.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border px-4">
          {candidates.map(({ source, candidate }) => (
            <li key={candidate.versionId} className="flex flex-wrap gap-x-4 gap-y-1 py-3">
              <Link
                to="/regulations/versions/$versionId"
                params={{ versionId: candidate.versionId }}
                className="font-medium underline"
              >
                Revisar {source.title}
              </Link>
              <span className="text-muted-foreground">
                {candidate.officialVersion && `Versión ${candidate.officialVersion}. `}
                Cargada el {formatMoment(candidate.retrievedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
