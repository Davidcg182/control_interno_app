import {
  type AuditPlanContentDto,
  type AuditPlanDto,
  auditPlanLimits,
  type PlanSuggestionDto,
  type SaveAuditPlanRequestDto,
} from '@app/audits/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { type ReactNode, type SubmitEvent, useId, useState } from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';
import {
  auditParticipantsQueryOptions,
  auditPlanQueryOptions,
  auditQueryOptions,
  auditRegulationsQueryOptions,
  formatAuditMoment,
  saveAuditPlan,
} from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { usePlanSuggestions } from '@/api/use-plan-suggestions';
import { AuditPlanAgenda } from '@/components/audit-plan-agenda';
import { AuditPlanApproval } from '@/components/audit-plan-approval';
import { AuditPlanCriteria, criterionTextId } from '@/components/audit-plan-criteria';
import { AuditPlanDownload } from '@/components/audit-plan-download';
import { AuditPlanSuggest } from '@/components/audit-plan-suggest';
import { PlanSuggestionCards } from '@/components/audit-plan-suggestions';
import { ChosenRegulations, MissingRegulations } from '@/components/audit-regulations-summary';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { planControlId } from '@/lib/plan-controls';
import { planFieldName } from '@/lib/plan-field-names';
import { fitsInPlan, withSuggestion } from '@/lib/plan-suggestions';

type TextField = Exclude<keyof AuditPlanContentDto, 'criteria' | 'agenda'>;

// What is being written, and the saved plan it started from.
interface Draft {
  base: AuditPlanDto;
  content: AuditPlanContentDto;
  // The suggestions taken into the content, until it is saved.
  accepted: string[];
}

// A draft is a copy of what was read, so the keys keep their order.
const isDirty = ({ base, content }: Omit<Draft, 'accepted'>) =>
  JSON.stringify(content) !== JSON.stringify(base.content);

const messages: Record<string, string> = {
  plan_dates_out_of_order: 'No se guardó: revisa las fechas y horas marcadas.',
  plan_approved: 'El plan ya está aprobado y no se puede cambiar. Lo que escribiste no se guardó.',
  criterion_regulation_not_chosen:
    'Un criterio usa una norma que ya no está en la auditoría. Elige otra en ese criterio y guarda de nuevo.',
  validation_failed:
    'No se guardó: hay un dato que no se puede guardar. Revisa las fechas y los textos pegados.',
  forbidden: 'Ya no puedes editar este plan: solo lo editan el Jefe y el auditor líder.',
  not_found: 'Ya no tienes acceso a esta auditoría. Lo que escribiste no se guardó.',
  unauthenticated: 'Tu sesión terminó. Copia lo que escribiste antes de volver a entrar.',
};

const dateErrors: Partial<Record<TextField, string>> = {
  endDate: 'Debe ser igual o posterior a la fecha de inicio.',
  closingDate: 'El cierre no puede ser antes de la apertura.',
  closingTime: 'El cierre no puede ser antes de la apertura.',
};

const codeOf = (error: Error | null) => (error instanceof ApiProblem ? error.code : undefined);

const fieldsOutOfOrder = (error: Error | null): string[] =>
  error instanceof ApiProblem && error.code === 'plan_dates_out_of_order'
    ? (z.array(z.string()).safeParse(error.extensions['fields']).data ?? [])
    : [];

/** The FO-EM-03 in the order of the paper form; who cannot edit it reads the same screen. */
export function AuditPlanForm({
  auditId,
  title,
  plan,
}: {
  auditId: string;
  title: string;
  plan: AuditPlanDto;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const norms = useQuery(auditRegulationsQueryOptions(auditId));
  const planKey = auditPlanQueryOptions(auditId).queryKey;
  const normsKey = auditRegulationsQueryOptions(auditId).queryKey;

  // A draft without changes gives way to a newer plan; one with changes never does by itself.
  const unsaved = draft !== null && isDirty(draft);
  const { base, content } =
    draft &&
    (unsaved ||
      // Each version counts its own revisions.
      (draft.base.version === plan.version && draft.base.revision >= plan.revision))
      ? draft
      : { base: plan, content: plan.content };
  // Undone by hand, what was accepted is no longer in the plan.
  const accepted = unsaved ? draft.accepted : [];
  const readOnly = !plan.canEdit && !unsaved;

  const suggestions = usePlanSuggestions(auditId, {
    enabled: plan.canEdit,
    revision: base.revision,
  });

  const save = useMutation({
    mutationFn: (body: SaveAuditPlanRequestDto) => saveAuditPlan(auditId, body),
    onSuccess: async (saved, sent) => {
      queryClient.setQueryData(planKey, saved);
      // What was typed meanwhile stays, now over what was just saved.
      setDraft((current) => ({
        base: saved,
        content: current && current.content !== sent.content ? current.content : saved.content,
        accepted: (current?.accepted ?? []).filter(
          (id) => !sent.acceptedSuggestionIds?.includes(id),
        ),
      }));
      suggestions.saved(sent.acceptedSuggestionIds ?? []);
      await queryClient.invalidateQueries({ queryKey: normsKey });
    },
    onError: async (error) => {
      const code = codeOf(error);
      if (code === 'criterion_regulation_not_chosen') {
        await queryClient.invalidateQueries({ queryKey: normsKey });
      }
      if (code === 'plan_changed' || code === 'plan_approved' || code === 'forbidden') {
        await queryClient.invalidateQueries({ queryKey: planKey });
      }
      if (code === 'plan_approved') {
        await queryClient.invalidateQueries({
          queryKey: auditQueryOptions(auditId).queryKey,
          exact: true,
        });
      }
    },
  });
  const blocker = useBlocker({
    shouldBlockFn: () => unsaved,
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });

  const change = (changes: Partial<AuditPlanContentDto>) => {
    setDraft({ base, content: { ...content, ...changes }, accepted });
  };
  const accept = (suggestion: PlanSuggestionDto) => {
    setDraft({
      base,
      content: withSuggestion(content, suggestion),
      accepted: [...accepted, suggestion.id],
    });
  };
  const edit = (suggestion: PlanSuggestionDto) => {
    // The field of a new criterion has to be on the page before it can take the focus.
    flushSync(() => {
      accept(suggestion);
    });
    const id =
      suggestion.field === 'criteria'
        ? criterionTextId(content.criteria.length)
        : planControlId(suggestion.field);
    const control = document.getElementById(id);
    if (!(control instanceof HTMLTextAreaElement)) return;
    control.focus();
    control.setSelectionRange(control.value.length, control.value.length);
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    save.mutate({
      revision: base.revision,
      content,
      ...(accepted.length > 0 ? { acceptedSuggestionIds: accepted } : {}),
    });
  };

  // A field stops being marked as soon as it changes, and a row keeps its mark if it moves.
  const outOfOrder = fieldsOutOfOrder(save.error);
  const sent = save.variables?.content;
  const text = (name: TextField, options: { multiline?: boolean; type?: 'date' | 'time' } = {}) => {
    const { multiline = false, type } = options;
    const marked = outOfOrder.includes(name) && sent?.[name] === content[name];
    return (
      <FormField
        id={planControlId(name)}
        label={
          name === 'otherReferenceDocuments'
            ? 'Otros documentos de referencia'
            : planFieldName(name)
        }
        optional
        multiline={multiline}
        readOnly={readOnly}
        {...(type
          ? { type }
          : { maxLength: multiline ? auditPlanLimits.long : auditPlanLimits.short })}
        error={marked ? dateErrors[name] : undefined}
        value={content[name]}
        onChange={(value) => {
          change({ [name]: value });
        }}
      />
    );
  };
  const long = (name: TextField) => text(name, { multiline: true });
  const day = (name: TextField) => text(name, { type: 'date' });
  const time = (name: TextField) => text(name, { type: 'time' });
  const nameOfNorm = (code: string) =>
    norms.data?.selected.find((norm) => norm.code === code)?.title ?? code;
  const cards = (name: PlanSuggestionDto['field']) =>
    !readOnly && (
      <PlanSuggestionCards
        suggestions={suggestions.pending.filter(
          ({ id, field }) => field === name && !accepted.includes(id),
        )}
        fits={(suggestion) => fitsInPlan(content, suggestion)}
        nameOfNorm={nameOfNorm}
        disabled={suggestions.ask.isPending}
        rejection={suggestions.reject}
        onAccept={accept}
        onEdit={edit}
      />
    );

  return (
    <>
      <form className="flex flex-col gap-8" onSubmit={onSubmit}>
        <Section title="Datos generales">
          <Columns>
            {day('startDate')}
            {day('endDate')}
            {text('auditNumber')}
          </Columns>
          {long('objective')}
          <Columns>
            {text('auditedArea')}
            {text('auditedProcess')}
            {text('processOwner')}
          </Columns>
          <Team auditId={auditId} />
          {long('otherNotified')}
        </Section>
        <Section title="Alcance, recursos y riesgos">
          {long('scope')}
          {!readOnly && (
            <AuditPlanSuggest
              content={content}
              hasNorms={norms.data && norms.data.selected.length > 0}
              unsaved={unsaved}
              suggestions={suggestions}
              nameOfNorm={nameOfNorm}
            />
          )}
          {long('resources')}
          {cards('resources')}
          {long('risksAndOpportunities')}
          {cards('risksAndOpportunities')}
        </Section>
        <Section title="Criterios">
          <AuditPlanCriteria
            criteria={content.criteria}
            norms={norms.data?.selected ?? []}
            readOnly={readOnly}
            onChange={(criteria) => {
              change({ criteria });
            }}
          />
          {cards('criteria')}
        </Section>
        <Section title="Referencias y método">
          {norms.data &&
            (norms.data.selected.length === 0 ? (
              <MissingRegulations />
            ) : (
              <ChosenRegulations selected={norms.data.selected} />
            ))}
          <Link
            to="/audits/$auditId/regulations"
            params={{ auditId }}
            className="self-start text-sm underline"
          >
            {norms.data?.canEdit ? 'Cambiar las normas de la auditoría' : 'Ver las normas'}
          </Link>
          {long('otherReferenceDocuments')}
          {long('methodology')}
        </Section>
        <Section title="Reuniones">
          <Columns>
            {day('openingDate')}
            {time('openingTime')}
            {text('openingPlace')}
          </Columns>
          <Columns>
            {day('closingDate')}
            {time('closingTime')}
            {text('closingPlace')}
          </Columns>
        </Section>
        <Section title="Agenda">
          <AuditPlanAgenda
            agenda={content.agenda}
            readOnly={readOnly}
            errorOf={(row, cell) => {
              const index = sent?.agenda.indexOf(row) ?? -1;
              return outOfOrder.includes(`agenda.${String(index)}.${cell}`)
                ? 'Debe ser posterior a la hora de inicio.'
                : undefined;
            }}
            onChange={(agenda) => {
              change({ agenda });
            }}
          />
        </Section>
        {long('observations')}

        <div className="sticky bottom-0 flex flex-col gap-3 border-t bg-background py-3">
          {save.isError && (
            <SaveProblem
              error={save.error}
              author={plan.lastChange?.displayName ?? null}
              onLoadSaved={() => {
                setDiscarding(true);
              }}
            />
          )}
          <div className="flex flex-wrap items-center gap-3">
            {!readOnly && (
              <Button type="submit" disabled={!unsaved || save.isPending}>
                {save.isPending ? 'Guardando…' : 'Guardar plan'}
              </Button>
            )}
            <p role="status" className="text-sm text-muted-foreground">
              {save.isSuccess && !unsaved && 'Plan guardado.'}
              {unsaved && !save.isPending && 'Tienes cambios sin guardar.'}
            </p>
            {base.lastChange && (
              <p className="text-sm text-muted-foreground sm:ml-auto">
                Último cambio: {base.lastChange.displayName ?? 'usuario deshabilitado'},{' '}
                {formatAuditMoment(base.lastChange.at)}
              </p>
            )}
          </div>
        </div>
      </form>
      {!plan.approval && (
        <AuditPlanDownload
          auditId={auditId}
          title={title}
          missingNorms={norms.data?.selected.length === 0}
          unsaved={unsaved}
        />
      )}
      <AuditPlanApproval auditId={auditId} title={title} plan={plan} unsaved={unsaved} />
      <ConfirmDialog
        open={discarding}
        title="¿Cargar la versión guardada?"
        warning="Se pierde lo que escribiste y no guardaste."
        confirmLabel="Descartar lo que escribí"
        cancelLabel="Seguir escribiendo"
        onConfirm={() => {
          setDiscarding(false);
          setDraft(null);
          save.reset();
        }}
        onCancel={() => {
          setDiscarding(false);
        }}
      />
      <ConfirmDialog
        open={blocker.status === 'blocked'}
        title="Tienes cambios sin guardar"
        warning="Si sales ahora, se pierde lo que escribiste."
        confirmLabel="Salir sin guardar"
        cancelLabel="Seguir escribiendo"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Columns({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-3">{children}</div>;
}

/** They come from the audit: here they are only shown, and changed where people take part. */
function Team({ auditId }: { auditId: string }) {
  const { data } = useQuery(auditParticipantsQueryOptions(auditId));
  if (!data) return null;
  const namesOf = (wanted: 'lead_auditor' | 'auditor') =>
    data.participants
      .filter(({ role, displayName }) => role === wanted && displayName !== null)
      .map(({ displayName }) => displayName)
      .join(', ') || 'Ninguno';
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Auditor líder</dt>
        <dd>{namesOf('lead_auditor')}</dd>
        <dt className="text-muted-foreground">Auditores acompañantes</dt>
        <dd>{namesOf('auditor')}</dd>
      </dl>
      <Link to="/audits/$auditId" params={{ auditId }} className="self-start text-sm underline">
        {data.canManage ? 'Invitar o quitar participantes' : 'Ver los participantes'}
      </Link>
    </div>
  );
}

function SaveProblem({
  error,
  author,
  onLoadSaved,
}: {
  error: Error;
  author: string | null;
  onLoadSaved: () => void;
}) {
  const code = codeOf(error);
  if (code === 'plan_changed') {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {author ?? 'Otra persona'} guardó cambios en este plan mientras escribías. Lo tuyo sigue
          en pantalla, sin guardar: copia lo que necesites antes de cargar la versión guardada.
        </AlertDescription>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 justify-self-start"
          onClick={onLoadSaved}
        >
          Cargar la versión guardada
        </Button>
      </Alert>
    );
  }
  const correlationId = error instanceof ApiProblem ? error.correlationId : null;
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {(code && messages[code]) ??
          `No se pudo guardar el plan. Intenta de nuevo.${correlationId ? ` Código para soporte: ${correlationId}` : ''}`}
      </AlertDescription>
    </Alert>
  );
}
