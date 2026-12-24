import type {
  CreateRegulationRequestDto,
  EntityRegulationRequestDto,
  RegulationInForceDto,
} from '@app/regulations/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import {
  cancelRequest,
  createRequest,
  regulationRequestsQueryOptions,
  regulationsInForceQueryOptions,
} from '@/api/entity-regulations';
import { formatMoment } from '@/api/regulations';
import { useActor } from '@/api/session';
import { useAttemptKey } from '@/api/use-attempt-key';
import { EntityDocuments } from '@/components/entity-documents';
import { FormField } from '@/components/form-field';
import { RegulationProblem, RegulationsLoadProblem } from '@/components/regulation-problem';
import { requestText } from '@/components/request-text';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { articlesText, parseArticles } from '@/lib/articles';
import { formatDay } from '@/lib/format-day';

/**
 * What a head of control sees: the norms are the operator's, so it asks for changes; the
 * documents are of its entity, so it keeps them.
 */
export function EntityRegulations() {
  const { capabilities } = useActor();
  return (
    <>
      <NationalRegulations />
      {capabilities.includes('regulations:document:read') && <EntityDocuments />}
    </>
  );
}

function NationalRegulations() {
  const { capabilities } = useActor();
  const inForce = useQuery(regulationsInForceQueryOptions);
  if (inForce.isPending) return <p className="text-muted-foreground">Cargando las normas…</p>;
  if (inForce.isError) {
    return (
      <RegulationsLoadProblem title="No se pudieron cargar las normas." error={inForce.error} />
    );
  }
  const { regulations } = inForce.data;
  return (
    <>
      {regulations.length === 0 ? (
        <p className="text-muted-foreground">Aún no hay normas vigentes.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border px-4">
          {regulations.map((regulation) => (
            <InForce key={regulation.code} regulation={regulation} />
          ))}
        </ul>
      )}
      {capabilities.includes('regulations:request:create') && (
        <RequestForm regulations={regulations} />
      )}
      {capabilities.includes('regulations:request:read') && <MyRequests />}
    </>
  );
}

function InForce({ regulation }: { regulation: RegulationInForceDto }) {
  const { title, kind, url, articlePrefixes, effectiveFrom, officialVersion } = regulation;
  return (
    <li aria-label={title} className="flex flex-col gap-1 py-3">
      <span className="font-medium">{title}</span>
      <span className="text-sm text-muted-foreground">
        Vigente desde el {formatDay(effectiveFrom)}.{' '}
        {officialVersion && `Versión ${officialVersion}. `}
        {kind !== 'guide' && `Artículos cargados: ${articlesText(articlePrefixes)}. `}
        <a href={url} target="_blank" rel="noreferrer" className="underline">
          Página oficial
        </a>
      </span>
    </li>
  );
}

type Kind = CreateRegulationRequestDto['kind'];
const empty = { norm: '', code: '', articles: '', reason: '' };

function RequestForm({ regulations }: { regulations: RegulationInForceDto[] }) {
  const queryClient = useQueryClient();
  const attempt = useAttemptKey();
  const formId = useId();
  const [kind, setKind] = useState<Kind>('include');
  const [fields, setFields] = useState(empty);
  const create = useMutation({
    mutationFn: (request: CreateRegulationRequestDto) =>
      createRequest(request, attempt.keyFor(request)),
    onSuccess: async () => {
      attempt.reset();
      setFields(empty);
      await queryClient.invalidateQueries({ queryKey: regulationRequestsQueryOptions.queryKey });
    },
  });
  const chosen = regulations.find((regulation) => regulation.code === fields.code);
  const takesArticles = kind === 'include' || (kind === 'change' && chosen?.kind !== 'guide');
  const field = (name: keyof typeof empty) => ({
    value: fields[name],
    onChange: (value: string) => {
      setFields((current) => ({ ...current, [name]: value }));
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const { norm, code, reason } = fields;
    const articlePrefixes = takesArticles ? parseArticles(fields.articles) : [];
    const articles = articlePrefixes.length > 0 ? { articlePrefixes } : {};
    if (kind === 'include') create.mutate({ kind, norm, ...articles, reason });
    else if (kind === 'change') create.mutate({ kind, code, ...articles, reason });
    else create.mutate({ kind, code, reason });
  };

  return (
    <form
      aria-labelledby={`${formId}-title`}
      className="flex max-w-xl flex-col gap-4"
      onSubmit={onSubmit}
    >
      <h2 id={`${formId}-title`} className="text-lg font-semibold">
        Solicitar un cambio
      </h2>
      <p className="text-sm text-muted-foreground">
        Las normas son las mismas para todas las entidades: el equipo de la plataforma revisa tu
        solicitud y te responde aquí.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${formId}-kind`}>Qué necesitas</Label>
        <select
          id={`${formId}-kind`}
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as Kind);
          }}
        >
          <option value="include">Incluir una norma</option>
          <option value="change">Cambiar los artículos</option>
          <option value="remove">Quitar una norma</option>
        </select>
      </div>
      {kind === 'include' ? (
        <FormField
          label="Nombre de la norma"
          placeholder="Ley 909 de 2004"
          maxLength={200}
          {...field('norm')}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${formId}-code`}>Norma</Label>
          <select
            id={`${formId}-code`}
            required
            className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
            value={fields.code}
            onChange={(event) => {
              field('code').onChange(event.target.value);
            }}
          >
            <option value="">Elige una norma</option>
            {regulations.map(({ code, title }) => (
              <option key={code} value={code}>
                {title}
              </option>
            ))}
          </select>
        </div>
      )}
      {takesArticles && (
        <FormField
          label="Artículos (opcional)"
          hint="Los que necesitas, separados por comas."
          placeholder="2.2.21, 2.2.22"
          optional
          {...field('articles')}
        />
      )}
      <FormField label="Motivo" maxLength={500} {...field('reason')} />
      {create.isError && (
        <RegulationProblem
          error={create.error}
          invalidMessage="Revisa los artículos. Escribe solo los números, separados por comas: 5, 12."
        />
      )}
      <Button type="submit" className="self-start" disabled={create.isPending}>
        Enviar solicitud
      </Button>
    </form>
  );
}

const statusNames: Record<EntityRegulationRequestDto['status'], string> = {
  pending: 'Pendiente',
  fulfilled: 'Atendida',
  rejected: 'Rechazada',
  cancelled: 'Anulada',
};

function MyRequests() {
  const { capabilities } = useActor();
  const queryClient = useQueryClient();
  const requests = useQuery(regulationRequestsQueryOptions);
  const cancel = useMutation({
    mutationFn: cancelRequest,
    // Also after an error: the operator may have answered first.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: regulationRequestsQueryOptions.queryKey }),
  });
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Mis solicitudes</h2>
      {cancel.isError && <RegulationProblem error={cancel.error} />}
      {requests.isPending && <p className="text-muted-foreground">Cargando las solicitudes…</p>}
      {requests.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las solicitudes."
          error={requests.error}
        />
      )}
      {requests.data?.requests.length === 0 && (
        <p className="text-muted-foreground">Aún no has enviado solicitudes.</p>
      )}
      {requests.data && requests.data.requests.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border px-4">
          {requests.data.requests.map((request) => (
            <li
              key={request.id}
              aria-label={request.norm}
              className="flex flex-wrap items-start justify-between gap-4 py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{request.norm}</span>
                <span className="text-sm">
                  {statusNames[request.status]} · {requestText(request)}
                </span>
                <span className="text-sm text-muted-foreground">
                  Enviada el {formatMoment(request.requestedAt)}: {request.reason}
                </span>
                {request.response && <span className="text-sm">Respuesta: {request.response}</span>}
              </div>
              {request.status === 'pending' &&
                capabilities.includes('regulations:request:create') && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={cancel.isPending}
                    onClick={() => {
                      cancel.mutate(request.id);
                    }}
                  >
                    Anular
                  </Button>
                )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
