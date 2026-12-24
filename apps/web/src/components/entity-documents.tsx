import type { DocumentEventDto, EntityDocumentDto } from '@app/regulations/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import {
  annulDocumentEvent,
  entityDocumentsQueryOptions,
  retireDocument,
} from '@/api/entity-documents';
import { useActor } from '@/api/session';
import { DecisionDialog } from '@/components/decision-dialog';
import { DocumentVersionForm } from '@/components/document-version-form';
import { EntityDocumentProblem } from '@/components/entity-document-problem';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import { documentKindNames } from '@/lib/document-kinds';
import { formatDay } from '@/lib/format-day';

/** The procedures and statutes of the entity: its searches cite them along with the norms. */
export function EntityDocuments() {
  const { capabilities } = useActor();
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Documentos de tu entidad</h2>
        <p className="text-sm text-muted-foreground">
          Procedimientos y estatutos propios. Solo los ve y los cita tu entidad.
        </p>
      </div>
      <Documents />
      {capabilities.includes('regulations:document:register') && <DocumentVersionForm />}
    </section>
  );
}

function Documents() {
  const documents = useQuery(entityDocumentsQueryOptions);
  if (documents.isPending) {
    return <p className="text-muted-foreground">Cargando los documentos…</p>;
  }
  if (documents.isError) {
    return (
      <RegulationsLoadProblem
        title="No se pudieron cargar los documentos."
        error={documents.error}
      />
    );
  }
  const { documents: listed } = documents.data;
  if (listed.length === 0) {
    return <p className="text-muted-foreground">Aún no hay documentos registrados.</p>;
  }
  return listed.map((document) => <DocumentCard key={document.code} document={document} />);
}

const statusNames: Record<EntityDocumentDto['status'], string> = {
  effective: 'Vigente',
  scheduled: 'Programado',
  retired: 'Retirado',
  none: 'Sin versión vigente',
};

const useRefresh = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: entityDocumentsQueryOptions.queryKey });
};

function DocumentCard({ document }: { document: EntityDocumentDto }) {
  const { capabilities } = useActor();
  const refresh = useRefresh();
  const titleId = useId();
  const [adding, setAdding] = useState(false);
  const { code, title, kind, status, events } = document;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <div>
        <h3 id={titleId} className="font-semibold">
          {code} · {title}
        </h3>
        <p className="text-sm text-muted-foreground">
          {documentKindNames[kind]} · {statusNames[status]}
        </p>
      </div>
      <ul className="flex flex-col divide-y">
        {events.map((event) => (
          <HistoryEvent key={event.id} event={event} events={events} />
        ))}
      </ul>
      <div className="flex gap-2">
        {capabilities.includes('regulations:document:register') && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAdding((open) => !open);
            }}
          >
            {adding ? 'Cerrar' : 'Nueva versión'}
          </Button>
        )}
        {document.retirable && capabilities.includes('regulations:document:retire') && (
          <DecisionDialog
            action="Retirar"
            title={`Retirar ${code}`}
            warning="Desde esa fecha nadie de tu entidad podrá citar este documento. Úsalo cuando deje de regir; si vuelve a regir, registra otra versión."
            dateLabel="Retirado desde"
            submitLabel="Retirar documento"
            problem={EntityDocumentProblem}
            decide={({ date, note }, key) => retireDocument(code, { retiredFrom: date, note }, key)}
            onDecided={refresh}
          />
        )}
      </div>
      {adding && <DocumentVersionForm document={{ code, title, kind }} />}
    </section>
  );
}

// The events come newest first, and only the newest live one can be annulled.
function afterAnnulling(annulled: DocumentEventDto, events: readonly DocumentEventDto[]): string {
  const next = events.find(({ id, annulment }) => id !== annulled.id && !annulment);
  if (!next) return 'El documento quedará sin versión vigente.';
  return next.type === 'version'
    ? `El documento quedará con la versión ${next.officialVersion}.`
    : `El documento quedará retirado desde el ${formatDay(next.date)}.`;
}

function HistoryEvent({
  event,
  events,
}: {
  event: DocumentEventDto;
  events: readonly DocumentEventDto[];
}) {
  const { capabilities } = useActor();
  const refresh = useRefresh();
  const { annulment, signedBy, note, date } = event;
  const isVersion = event.type === 'version';
  const action = isVersion ? `Anular la versión ${event.officialVersion}` : 'Anular el retiro';
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">
          {isVersion
            ? `Versión ${event.officialVersion}, desde el ${formatDay(date)}`
            : `Retirado desde el ${formatDay(date)}`}
          {isVersion && event.effective && ' · Vigente'}
        </span>
        <span className="text-sm text-muted-foreground">
          {isVersion &&
            `${event.sourceFile}: ${String(event.pageCount)} páginas, ${String(event.sectionCount)} secciones. `}
          {signedBy}: {note}
        </span>
        {annulment && (
          <span className="text-sm">
            {isVersion ? 'Anulada' : 'Anulado'} por {annulment.annulledBy}: {annulment.note}
          </span>
        )}
      </div>
      {event.annullable && capabilities.includes('regulations:document:annul') && (
        <DecisionDialog
          action={action}
          title={action}
          warning={`Úsalo si se registró por error. ${afterAnnulling(event, events)} Lo anulado sigue en el historial.`}
          submitLabel="Anular"
          problem={EntityDocumentProblem}
          decide={({ note: reason }) => annulDocumentEvent(event, reason)}
          onDecided={refresh}
        />
      )}
    </li>
  );
}
