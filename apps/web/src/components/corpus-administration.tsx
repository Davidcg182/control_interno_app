import type { CorpusSourceOverviewDto } from '@app/regulations/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatMoment, regulationsQueryOptions } from '@/api/regulations';
import { useActor } from '@/api/session';
import { AddRegulationForm } from '@/components/add-regulation-form';
import { PendingRequests } from '@/components/pending-requests';
import { RegulationCard } from '@/components/regulation-card';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** The national corpus as the operator administers it. */
export function CorpusAdministration({ recalibrate }: { recalibrate?: string | undefined }) {
  const { capabilities } = useActor();
  const regulations = useQuery(regulationsQueryOptions);
  if (regulations.isPending) return <p className="text-muted-foreground">Cargando las normas…</p>;
  if (regulations.isError) {
    return (
      <RegulationsLoadProblem title="No se pudieron cargar las normas." error={regulations.error} />
    );
  }
  const { sources } = regulations.data;
  return (
    <>
      {recalibrate && (
        <Alert>
          <AlertDescription>
            {recalibrate} cambió. Falta recalibrar la búsqueda: avisa al equipo técnico.
          </AlertDescription>
        </Alert>
      )}
      {capabilities.includes('regulations:request:resolve') && <PendingRequests />}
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
