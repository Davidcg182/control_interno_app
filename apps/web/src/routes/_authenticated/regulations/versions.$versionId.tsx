import type { ComparedUnitDto, CorpusVersionComparisonDto } from '@app/regulations/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { ApiProblem } from '@/api/client';
import {
  approveVersion,
  dismissVersion,
  formatMoment,
  regulationsQueryOptions,
  versionComparisonQueryOptions,
} from '@/api/regulations';
import { useActor } from '@/api/session';
import { NoAccess } from '@/components/no-access';
import { RegulationDecisionDialog } from '@/components/regulation-decision-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { articlesText } from '@/lib/articles';
import { formatDay } from '@/lib/format-day';

export const Route = createFileRoute('/_authenticated/regulations/versions/$versionId')({
  component: VersionPage,
});

type UnitComparison = CorpusVersionComparisonDto['units'][number];
type Change = UnitComparison['change'];

function VersionPage() {
  const { capabilities } = useActor();
  const { versionId } = Route.useParams();
  if (!capabilities.includes('regulations:source:read')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <Link to="/regulations" className="text-sm text-muted-foreground hover:underline">
        ← Normas
      </Link>
      <VersionReview versionId={versionId} />
    </section>
  );
}

function VersionReview({ versionId }: { versionId: string }) {
  const comparison = useQuery(versionComparisonQueryOptions(versionId));
  if (comparison.isPending) return <p className="text-muted-foreground">Comparando el texto…</p>;
  if (comparison.isError) {
    const problem = comparison.error instanceof ApiProblem ? comparison.error : null;
    if (problem?.status === 404) {
      return <p className="text-muted-foreground">No encontramos esta versión.</p>;
    }
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudo cargar la versión.</AlertTitle>
        {problem?.correlationId && (
          <AlertDescription>Código para soporte: {problem.correlationId}</AlertDescription>
        )}
      </Alert>
    );
  }
  const { source, version, base, units } = comparison.data;
  return (
    <article className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{source.title}</h1>
        <p className="text-sm text-muted-foreground">
          {source.code} · {version.officialVersion && `Versión ${version.officialVersion} · `}
          Cargada el {formatMoment(version.retrievedAt)} ·{' '}
          <a href={source.url} target="_blank" rel="noreferrer" className="underline">
            Página oficial
          </a>
        </p>
      </div>
      <p>
        {base
          ? `Se compara con la versión que rige desde el ${formatDay(base.effectiveFrom)}.`
          : 'Esta norma no tiene otra versión aprobada: todo el texto es nuevo.'}
      </p>
      {(version.articlePrefixes.length > 0 || (base?.articlePrefixes.length ?? 0) > 0) && (
        <p>
          Artículos cargados: {articlesText(version.articlePrefixes)}.
          {base && ` La versión vigente: ${articlesText(base.articlePrefixes)}.`}
        </p>
      )}
      <Decisions comparison={comparison.data} />
      <Units units={units} />
    </article>
  );
}

function Decisions({
  comparison: { source, version },
}: {
  comparison: CorpusVersionComparisonDto;
}) {
  const { capabilities } = useActor();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { versionId, status } = version;
  if (status === 'approved') return <p>Esta versión ya está aprobada.</p>;
  if (status === 'dismissed') return <p>Esta versión se descartó.</p>;
  const goBack = async (search: { recalibrate?: string } = {}) => {
    queryClient.removeQueries({ queryKey: versionComparisonQueryOptions(versionId).queryKey });
    await queryClient.invalidateQueries({ queryKey: regulationsQueryOptions.queryKey });
    await navigate({ to: '/regulations', search });
  };
  return (
    <div className="flex gap-2">
      {capabilities.includes('regulations:version:approve') && (
        <RegulationDecisionDialog
          action="Aprobar"
          variant="default"
          title={`Aprobar ${source.title}`}
          warning="La aprobación no se puede deshacer y afecta a todas las entidades: desde esa fecha sus auditorías citarán este texto."
          dateLabel="Rige desde"
          submitLabel="Aprobar versión"
          decide={({ date, note }) => approveVersion(versionId, { effectiveFrom: date, note })}
          onDecided={() => goBack({ recalibrate: source.code })}
        />
      )}
      {capabilities.includes('regulations:version:dismiss') && (
        <RegulationDecisionDialog
          action="Descartar"
          title={`Descartar ${source.title}`}
          warning="Esta versión no se podrá aprobar. Si vuelves a cargar el mismo texto, aparecerá como una versión nueva por revisar."
          submitLabel="Descartar versión"
          decide={({ note }) => dismissVersion(versionId, { note })}
          onDecided={() => goBack()}
        />
      )}
    </div>
  );
}

const changeNames: Record<Change, [singular: string, plural: string]> = {
  changed: ['cambiado', 'cambiados'],
  added: ['nuevo', 'nuevos'],
  removed: ['eliminado', 'eliminados'],
  same: ['sin cambios', 'sin cambios'],
};

const countsText = (units: readonly UnitComparison[]) =>
  (Object.keys(changeNames) as Change[])
    .map((change) => {
      const count = units.filter((unit) => unit.change === change).length;
      return `${String(count)} ${changeNames[change][count === 1 ? 0 : 1]}`;
    })
    .join(', ');

function unitName(unit: ComparedUnitDto): string {
  switch (unit.kind) {
    case 'article':
      return `Artículo ${unit.article}`;
    case 'section':
      return unit.section === 'preamble' ? 'Preámbulo' : 'Cierre';
    case 'document_section':
      return unit.path;
  }
}

function Units({ units }: { units: UnitComparison[] }) {
  const filterId = useId();
  const [onlyChanges, setOnlyChanges] = useState(true);
  const shown = onlyChanges ? units.filter((unit) => unit.change !== 'same') : units;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p>{countsText(units)}</p>
        <div className="flex items-center gap-2">
          <Label htmlFor={filterId}>Mostrar</Label>
          <select
            id={filterId}
            className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
            value={onlyChanges ? 'changes' : 'all'}
            onChange={(event) => {
              setOnlyChanges(event.target.value === 'changes');
            }}
          >
            <option value="changes">Solo cambios</option>
            <option value="all">Todo el texto</option>
          </select>
        </div>
      </div>
      {shown.length === 0 && <p className="text-muted-foreground">No hay cambios en el texto.</p>}
      {shown.map((unit) => (
        <UnitCard key={unitName(unit.unit)} unit={unit} />
      ))}
    </>
  );
}

function UnitCard({ unit: { unit, change, before, after } }: { unit: UnitComparison }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id={titleId} className="font-semibold">
          {unitName(unit)}
        </h2>
        <span className="text-sm text-muted-foreground">{changeNames[change][0]}</span>
      </div>
      {change === 'changed' ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Text label="Antes" text={before} />
          <Text label="Después" text={after} />
        </div>
      ) : (
        <Text text={after ?? before} />
      )}
    </section>
  );
}

function Text({ label, text }: { label?: string; text: string | undefined }) {
  return (
    <div className="min-w-0">
      {label && <h3 className="mb-1 text-sm font-medium text-muted-foreground">{label}</h3>}
      <p className="text-sm break-words whitespace-pre-wrap">{text}</p>
    </div>
  );
}
