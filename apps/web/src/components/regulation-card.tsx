import type { CorpusSourceOverviewDto } from '@app/regulations/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type SubmitEvent, useId, useState } from 'react';
import {
  formatMoment,
  reactivateSource,
  regulationsQueryOptions,
  requestIngestion,
  retireSource,
  uploadGuide,
} from '@/api/regulations';
import { useActor } from '@/api/session';
import { useAttemptKey } from '@/api/use-attempt-key';
import { ChangeArticlesDialog } from '@/components/change-articles-dialog';
import { RegulationDecisionDialog } from '@/components/regulation-decision-dialog';
import { ingestionFailureText, RegulationProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { articlesText } from '@/lib/articles';
import { formatDay } from '@/lib/format-day';

type Source = CorpusSourceOverviewDto;

function stateText({ state }: Source): string {
  switch (state.status) {
    case 'effective':
      return `Vigente desde el ${formatDay(state.effectiveFrom)}`;
    case 'scheduled':
      return `Programada: rige desde el ${formatDay(state.effectiveFrom)}`;
    case 'retired':
      return `Retirada desde el ${formatDay(state.retiredFrom)}`;
    case 'none':
      return 'Sin versión aprobada';
  }
}

const useRefresh = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: regulationsQueryOptions.queryKey });
};

export function RegulationCard({ source }: { source: Source }) {
  const { capabilities } = useActor();
  const refresh = useRefresh();
  const titleId = useId();
  const { code, title, state } = source;
  const canIngest = capabilities.includes('regulations:version:ingest');
  const navigate = useNavigate();
  const inForce = state.status === 'effective' || state.status === 'scheduled';
  // A later approval already brings it back: the API would refuse another reactivation.
  const canComeBack =
    state.status === 'retired' &&
    !source.approvals.some((approval) => approval.effectiveFrom > state.retiredFrom);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <div>
        <h3 id={titleId} className="text-lg font-semibold">
          {title}
        </h3>
        <p className="text-sm text-muted-foreground">
          {code} ·{' '}
          <a href={source.url} target="_blank" rel="noreferrer" className="underline">
            Página oficial
          </a>
        </p>
      </div>
      <p>{stateText(source)}</p>
      {source.loadedOfficialVersion && (
        <p className="text-sm">Versión cargada: {source.loadedOfficialVersion}</p>
      )}
      {source.kind !== 'guide' && (
        <p className="text-sm">Artículos cargados: {articlesText(source.articlePrefixes)}</p>
      )}
      <LastIngestion source={source} />
      <History source={source} />
      {canIngest &&
        (source.kind === 'guide' ? <GuideForm source={source} /> : <LoadText source={source} />)}
      {inForce && capabilities.includes('regulations:source:retire') && (
        <div>
          <RegulationDecisionDialog
            action="Retirar"
            title={`Retirar ${title}`}
            warning="El retiro afecta a todas las entidades: desde esa fecha nadie podrá elegir ni citar esta norma en una auditoría nueva. Se puede reactivar después, desde una fecha posterior al retiro."
            dateLabel="Retirada desde"
            submitLabel="Retirar norma"
            decide={({ date, note }, key) => retireSource(code, { retiredFrom: date, note }, key)}
            onDecided={refresh}
          />
        </div>
      )}
      {canComeBack && capabilities.includes('regulations:source:reactivate') && (
        <div>
          <RegulationDecisionDialog
            action="Reactivar"
            title={`Reactivar ${title}`}
            warning="Afecta a todas las entidades: desde esa fecha podrán volver a elegir y citar esta norma, con el mismo texto que tenía al retirarla."
            dateLabel="Rige desde"
            submitLabel="Reactivar norma"
            decide={({ date, note }, key) =>
              reactivateSource(code, { effectiveFrom: date, note }, key)
            }
            onDecided={async () => {
              await refresh();
              await navigate({ to: '/regulations', search: { recalibrate: code } });
            }}
          />
        </div>
      )}
    </section>
  );
}

function LastIngestion({ source: { lastIngestion } }: { source: Source }) {
  if (!lastIngestion) return null;
  const { status, failure, missingArticles, startedAt, finishedAt } = lastIngestion;
  if (status === 'running') {
    return (
      <p role="status" className="text-sm">
        Cargando el texto. Puede tardar varios minutos; puedes salir de esta página y volver.
      </p>
    );
  }
  const when = formatMoment(finishedAt ?? startedAt);
  if (status === 'failed') {
    return (
      <p className="text-sm text-destructive">
        La última carga falló ({when}). {ingestionFailureText(failure, missingArticles)}
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      Última carga: {when}, {status === 'created' ? 'encontró un texto nuevo' : 'sin cambios'}.
    </p>
  );
}

function History({ source: { approvals, retirements } }: { source: Source }) {
  const events = [
    ...approvals.map((a) => ({
      key: `approval-${a.effectiveFrom}`,
      date: a.effectiveFrom,
      text: `Aprobada por ${a.approvedBy}, rige desde el ${formatDay(a.effectiveFrom)}: ${a.note}`,
    })),
    ...retirements.map((r) => ({
      key: `retirement-${r.retiredFrom}`,
      date: r.retiredFrom,
      text: `Retirada por ${r.retiredBy}, desde el ${formatDay(r.retiredFrom)}: ${r.note}`,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (events.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
      {events.map((event) => (
        <li key={event.key}>{event.text}</li>
      ))}
    </ul>
  );
}

const isLoading = (source: Source) => source.lastIngestion?.status === 'running';

function LoadText({ source }: { source: Source }) {
  const refresh = useRefresh();
  const load = useMutation({
    // One key per click: the button stays disabled until the ingestion ends.
    mutationFn: () => requestIngestion(source.code, crypto.randomUUID()),
    onSettled: refresh,
  });
  const loadedBefore = source.approvals.length > 0 || source.candidates.length > 0;
  return (
    <>
      {load.isError && <RegulationProblem error={load.error} />}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={load.isPending || isLoading(source)}
          onClick={() => {
            load.mutate();
          }}
        >
          {loadedBefore ? 'Buscar cambios' : 'Cargar texto'}
        </Button>
        <ChangeArticlesDialog
          source={source}
          disabled={load.isPending || isLoading(source)}
          onRequested={refresh}
        />
      </div>
    </>
  );
}

function GuideForm({ source }: { source: Source }) {
  const refresh = useRefresh();
  const attempt = useAttemptKey();
  const fieldId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [officialVersion, setOfficialVersion] = useState('');
  // Remounts the file input: a browser never lets its value be cleared from React.
  const [round, setRound] = useState(0);
  const upload = useMutation({
    mutationFn: (chosen: File) =>
      uploadGuide(
        source.code,
        { file: chosen, officialVersion },
        attempt.keyFor([officialVersion, chosen.name, chosen.size, chosen.lastModified]),
      ),
    onSuccess: () => {
      attempt.reset();
      setFile(null);
      setOfficialVersion('');
      setRound((n) => n + 1);
    },
    onSettled: refresh,
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (file) upload.mutate(file);
  };
  return (
    <form className="flex max-w-xl flex-col gap-3" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${fieldId}-file`}>Archivo PDF</Label>
        <Input
          key={round}
          id={`${fieldId}-file`}
          type="file"
          accept="application/pdf"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
          }}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${fieldId}-version`}>Versión que dice la guía</Label>
        <Input
          id={`${fieldId}-version`}
          required
          maxLength={10}
          value={officialVersion}
          onChange={(event) => {
            setOfficialVersion(event.target.value);
          }}
        />
      </div>
      {upload.isError && <RegulationProblem error={upload.error} />}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="self-start"
        disabled={!file || upload.isPending || isLoading(source)}
      >
        Cargar PDF
      </Button>
    </form>
  );
}
