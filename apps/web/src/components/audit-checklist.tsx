import type {
  ChecklistDto,
  ChecklistItemContentDto,
  ChecklistItemDto,
  ChecklistPhaseDto,
  PlanCriterionDto,
} from '@app/audits/contracts';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { auditRegulationsQueryOptions } from '@/api/audits';
import {
  addChecklistItem,
  changeChecklistItem,
  checklistFormQueryOptions,
  checklistPhaseLabels,
  checklistPhases,
  checklistQueryOptions,
  downloadChecklist,
  moveChecklistItem,
  removeChecklistItem,
} from '@/api/checklists';
import { useAttemptKey } from '@/api/use-attempt-key';
import { ChecklistItemForm, sameContent } from '@/components/checklist-item-form';
import { ChecklistProblem, isChecklistOutdated } from '@/components/checklist-problem';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormDownload } from '@/components/form-download';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { UnsavedChangesGuard } from '@/components/unsaved-changes-guard';
import { whoAndWhen } from '@/lib/who-and-when';

// The one question being written. Only one: on a phone, two half written would be easy to lose.
interface Editor {
  // Another one is another form, which takes the focus.
  key: string;
  // The saved question it started from; null is a new one.
  base: ChecklistItemDto | null;
  initial: ChecklistItemContentDto;
  content: ChecklistItemContentDto;
}

const editorOf = (base: ChecklistItemDto): Editor => {
  const { phase, question, criterion } = base;
  const content = { phase, question, criterion };
  return { key: base.id, base, initial: content, content };
};
const newEditor = (phase: ChecklistPhaseDto, criterion: PlanCriterionDto | null = null): Editor => {
  const content = { phase, question: '', criterion };
  return { key: crypto.randomUUID(), base: null, initial: content, content };
};

/** The FO-EM-04, one question at a time; who cannot change it reads the same screen. */
export function AuditChecklist({
  auditId,
  title,
  checklist,
  reading,
}: {
  auditId: string;
  title: string;
  checklist: ChecklistDto;
  // The query of the page: another one here would read the checklist twice.
  reading: Pick<UseQueryResult, 'isFetching' | 'isError' | 'refetch'>;
}) {
  const { status, canEdit, criteria, items } = checklist;
  const queryClient = useQueryClient();
  const options = checklistQueryOptions(auditId);
  const form = useQuery(checklistFormQueryOptions(auditId));
  const norms = useQuery(auditRegulationsQueryOptions(auditId));
  const attempt = useAttemptKey();
  const [editor, setEditor] = useState<Editor | null>(null);
  // Where to go once the person gives up what is written; null closes the form.
  const [leavingTo, setLeavingTo] = useState<{ next: Editor | null } | null>(null);
  const [removing, setRemoving] = useState<ChecklistItemDto | null>(null);

  const unsaved = editor !== null && !sameContent(editor.content, editor.initial);
  const saved = editor?.base && items.find(({ id }) => id === editor.base?.id);
  const newer = saved && saved.revision !== editor.base?.revision ? saved : null;
  const withdrawn = items.filter(({ criterionInPlan }) => criterionInPlan === false).length;

  const nameOfCriterion = ({ regulationCode, text }: PlanCriterionDto) => {
    const norm = norms.data?.selected.find(({ code }) => code === regulationCode)?.title;
    return [norm ?? regulationCode ?? 'Sin norma', text].filter(Boolean).join(' · ');
  };
  const show = (next: ChecklistDto) => {
    queryClient.setQueryData(options.queryKey, next);
  };
  const onError = async (error: Error) => {
    if (isChecklistOutdated(error)) {
      await queryClient.invalidateQueries({ queryKey: options.queryKey });
    }
  };

  const save = useMutation({
    mutationFn: ({ base, content }: Editor) =>
      base
        ? changeChecklistItem(auditId, base.id, {
            ...content,
            revision: newer?.revision ?? base.revision,
          })
        : addChecklistItem(auditId, content, attempt.keyFor(content)),
    onSuccess: (next, { base, content }) => {
      show(next);
      attempt.reset();
      // In the field the questions come one after another, mostly on the same criterion.
      setEditor(base ? null : newEditor(content.phase, content.criterion));
    },
    onError,
  });
  const change = useMutation({
    mutationFn: (action: { itemId: string; send: () => Promise<ChecklistDto> }) => action.send(),
    onSuccess: show,
    onError,
  });
  const act = (itemId: string, send: () => Promise<ChecklistDto>) => {
    if (change.isPending) return;
    save.reset();
    change.mutate({ itemId, send });
  };

  const open = (next: Editor | null) => {
    save.reset();
    setLeavingTo(null);
    setEditor(next);
  };
  const goTo = (next: Editor | null) => {
    if (unsaved) setLeavingTo({ next });
    else open(next);
  };

  const editorForm = editor && (
    <ChecklistItemForm
      key={editor.key}
      content={editor.content}
      isNew={!editor.base}
      criteria={criteria}
      withdrawn={
        editor.base?.criterionInPlan === false || saved?.criterionInPlan === false
          ? editor.initial.criterion
          : null
      }
      nameOfCriterion={nameOfCriterion}
      newer={newer}
      saving={save.isPending}
      error={save.error}
      onChange={(content) => {
        setEditor({ ...editor, content });
      }}
      onSave={() => {
        save.mutate(editor);
      }}
      onKeepNewer={() => {
        open(null);
      }}
      onCancel={() => {
        goTo(null);
      }}
    />
  );

  return (
    <>
      <StatusNotice auditId={auditId} checklist={checklist} />
      {withdrawn > 0 && (
        <Alert>
          <AlertDescription>
            {withdrawn === 1
              ? '1 pregunta tiene un criterio que ya no está en el plan.'
              : `${String(withdrawn)} preguntas tienen un criterio que ya no está en el plan.`}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          className="h-11"
          disabled={reading.isFetching}
          onClick={() => {
            void reading.refetch();
          }}
        >
          {reading.isFetching ? 'Actualizando…' : 'Actualizar'}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {unsaved
            ? 'Tienes una pregunta sin guardar.'
            : change.isPending
              ? 'Guardando…'
              : save.isSuccess && 'Pregunta guardada.'}
        </p>
      </div>
      {reading.isError && !reading.isFetching && (
        <Alert variant="destructive">
          <AlertDescription>No se pudo actualizar la lista. Intenta de nuevo.</AlertDescription>
        </Alert>
      )}
      {(canEdit || items.length > 0 || editor) &&
        checklistPhases.map((phase) => {
          const name = checklistPhaseLabels[phase];
          const ofPhase = items.filter((item) => item.phase === phase);
          // A new question, or one that somebody removed while it was being written.
          const apart = editor && !saved && editor.initial.phase === phase;
          return (
            <Phase key={phase} title={`${name} (${String(ofPhase.length)})`}>
              {ofPhase.length === 0 && !apart && (
                <p className="text-muted-foreground">Aún no hay preguntas.</p>
              )}
              {ofPhase.length > 0 && (
                <ol className="flex flex-col gap-3">
                  {ofPhase.map((item, index) => (
                    <li key={item.id}>
                      {item.id === saved?.id ? (
                        editorForm
                      ) : (
                        <Question
                          item={item}
                          index={index}
                          count={ofPhase.length}
                          place={`pregunta ${String(index + 1)} de ${name}`}
                          criterion={item.criterion && nameOfCriterion(item.criterion)}
                          canEdit={canEdit}
                          busy={change.isPending}
                          error={change.variables?.itemId === item.id ? change.error : null}
                          onEdit={() => {
                            goTo(editorOf(item));
                          }}
                          onMove={(after) => {
                            const neighbour = after < 0 ? null : (ofPhase[after]?.id ?? null);
                            act(item.id, () => moveChecklistItem(auditId, item.id, neighbour));
                          }}
                          onRemove={() => {
                            setRemoving(item);
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {apart && editorForm}
              {canEdit && !(apart && !editor.base) && (
                <Button
                  variant="outline"
                  className="h-11 self-start"
                  aria-label={`Agregar pregunta en ${name}`}
                  onClick={() => {
                    goTo(newEditor(phase));
                  }}
                >
                  Agregar pregunta
                </Button>
              )}
            </Phase>
          );
        })}
      {status !== 'locked' && (
        <FormDownload
          heading="Documento de la lista"
          code="FO-EM-04"
          auditTitle={title}
          form={form.data}
          blocked={unsaved && 'Guarda la pregunta que estás escribiendo para descargar la lista.'}
          problems={{
            checklist_locked: 'La lista está en pausa porque el plan se está cambiando.',
          }}
          download={(output) => downloadChecklist(auditId, output)}
          onDownloaded={() => queryClient.invalidateQueries(checklistFormQueryOptions(auditId))}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title="¿Quitar esta pregunta?"
        warning={`Se quita para todo el equipo: «${removing?.question ?? ''}»`}
        confirmLabel="Quitar pregunta"
        cancelLabel="Cancelar"
        onConfirm={() => {
          if (removing) act(removing.id, () => removeChecklistItem(auditId, removing.id));
          setRemoving(null);
        }}
        onCancel={() => {
          setRemoving(null);
        }}
      />
      <ConfirmDialog
        open={leavingTo !== null}
        title="Tienes una pregunta sin guardar"
        warning="Si sigues, se pierde lo que escribiste."
        confirmLabel="Descartar lo que escribí"
        cancelLabel="Seguir escribiendo"
        onConfirm={() => {
          open(leavingTo?.next ?? null);
        }}
        onCancel={() => {
          setLeavingTo(null);
        }}
      />
      <UnsavedChangesGuard unsaved={unsaved} />
    </>
  );
}

function StatusNotice({
  auditId,
  checklist: { status, canEdit, items },
}: {
  auditId: string;
  checklist: ChecklistDto;
}) {
  if (status === 'locked') {
    return (
      <Alert>
        <AlertDescription>
          <p>
            {items.length > 0
              ? 'La lista está en pausa: el plan se está cambiando. Las preguntas se conservan y se podrán editar cuando el plan se apruebe de nuevo.'
              : 'La lista se habilita cuando el plan esté aprobado.'}
          </p>
          <Link
            to="/audits/$auditId/plan"
            params={{ auditId }}
            className="inline-block py-3 underline"
          >
            Ir al plan
          </Link>
        </AlertDescription>
      </Alert>
    );
  }
  return canEdit ? null : (
    <p className="text-sm text-muted-foreground">Puedes leer la lista, pero no cambiarla.</p>
  );
}

function Phase({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

interface QuestionProps {
  item: ChecklistItemDto;
  index: number;
  count: number;
  // What its buttons act on, for who does not see where they are.
  place: string;
  criterion: string | null;
  canEdit: boolean;
  busy: boolean;
  error: Error | null;
  onEdit: () => void;
  // The place of the question it goes after; -1 puts it first.
  onMove: (after: number) => void;
  onRemove: () => void;
}

function Question({
  item,
  index,
  count,
  place,
  criterion,
  canEdit,
  busy,
  error,
  onEdit,
  onMove,
  onRemove,
}: QuestionProps) {
  const pressed = useRef<HTMLButtonElement>(null);
  // The browser drops the focus of what it moves, and whoever uses the keyboard would start over.
  useEffect(() => {
    pressed.current?.focus();
    pressed.current = null;
  }, [index]);
  const move = (label: string, possible: boolean, after: number) => (
    <Button
      variant="outline"
      className="h-11 aria-disabled:opacity-50"
      aria-label={`${label} ${place}`}
      // Not disabled: it would lose the focus at each end.
      aria-disabled={!possible || busy}
      onClick={({ currentTarget }) => {
        if (!possible || busy) return;
        pressed.current = currentTarget;
        onMove(after);
      }}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <p className="break-words whitespace-pre-wrap">{item.question}</p>
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <span className="break-words">{criterion ? `Criterio: ${criterion}` : 'Sin criterio'}</span>
        {item.criterionInPlan === false && (
          <strong className="font-medium text-destructive">Criterio retirado del plan</strong>
        )}
        <span>Último cambio: {whoAndWhen(item.lastChange)}</span>
      </div>
      {error && <ChecklistProblem error={error} />}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-11"
            aria-label={`Editar ${place}`}
            onClick={onEdit}
          >
            Editar
          </Button>
          {move('Subir', index > 0, index - 2)}
          {move('Bajar', index < count - 1, index + 1)}
          <Button
            variant="ghost"
            className="h-11"
            aria-label={`Quitar ${place}`}
            onClick={onRemove}
          >
            Quitar
          </Button>
        </div>
      )}
    </div>
  );
}
