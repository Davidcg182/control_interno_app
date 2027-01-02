import {
  type ChecklistItemContentDto,
  type ChecklistItemDto,
  checklistLimits,
  type ChecklistPhaseDto,
  type PlanCriterionDto,
} from '@app/audits/contracts';
import { type ReactNode, type SubmitEvent, useEffect, useId, useRef } from 'react';
import { checklistPhaseLabels, checklistPhases } from '@/api/checklists';
import { ChecklistProblem, isItemChanged } from '@/components/checklist-problem';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { whoAndWhen } from '@/lib/who-and-when';

const sameCriterion = (a: PlanCriterionDto | null, b: PlanCriterionDto | null) =>
  a?.regulationCode === b?.regulationCode && a?.text === b?.text;

export const sameContent = (a: ChecklistItemContentDto, b: ChecklistItemContentDto) =>
  a.phase === b.phase && a.question === b.question && sameCriterion(a.criterion, b.criterion);

interface ChecklistItemFormProps {
  content: ChecklistItemContentDto;
  // A new question takes the phase it was asked from.
  isNew: boolean;
  // The ones of the plan, plus the one the question has even if the plan no longer does.
  criteria: PlanCriterionDto[];
  withdrawn: PlanCriterionDto | null;
  nameOfCriterion: (criterion: PlanCriterionDto) => string;
  // The question as somebody else left it after this person opened it.
  newer: ChecklistItemDto | null;
  saving: boolean;
  error: Error | null;
  onChange: (content: ChecklistItemContentDto) => void;
  onSave: () => void;
  onKeepNewer: () => void;
  onCancel: () => void;
}

/** One question being written, in its place of the checklist. */
export function ChecklistItemForm({
  content,
  isNew,
  criteria,
  withdrawn,
  nameOfCriterion,
  newer,
  saving,
  error,
  onChange,
  onSave,
  onKeepNewer,
  onCancel,
}: ChecklistItemFormProps) {
  const id = useId();
  const questionRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = questionRef.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);
  const offered = withdrawn ? [...criteria, withdrawn] : criteria;
  const chosen = offered.findIndex((criterion) => sameCriterion(criterion, content.criterion));
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    onSave();
  };

  return (
    <form className="flex flex-col gap-4 rounded-lg border p-4" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-question`}>Pregunta</Label>
        <Textarea
          ref={questionRef}
          id={`${id}-question`}
          required
          maxLength={checklistLimits.question}
          value={content.question}
          onChange={(event) => {
            onChange({ ...content, question: event.target.value });
          }}
        />
      </div>
      {!isNew && (
        <Choice
          id={`${id}-phase`}
          label="Fase"
          value={content.phase}
          onChange={(phase) => {
            onChange({ ...content, phase: phase as ChecklistPhaseDto });
          }}
        >
          {checklistPhases.map((phase) => (
            <option key={phase} value={phase}>
              {checklistPhaseLabels[phase]}
            </option>
          ))}
        </Choice>
      )}
      <Choice
        id={`${id}-criterion`}
        label="Criterio del plan"
        value={String(chosen)}
        onChange={(index) => {
          onChange({ ...content, criterion: offered[Number(index)] ?? null });
        }}
      >
        <option value="-1">Sin criterio</option>
        {offered.map((criterion, index) => (
          <option key={index} value={index}>
            {nameOfCriterion(criterion)}
            {criterion === withdrawn && ' (retirado del plan)'}
          </option>
        ))}
      </Choice>
      {newer && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>
              {whoAndWhen(newer.lastChange)} cambió esta pregunta. Lo que escribiste sigue aquí, sin
              guardar. La guardada dice:
            </p>
            <blockquote className="my-2 border-l-2 pl-3 break-words whitespace-pre-wrap text-foreground">
              {newer.question}
            </blockquote>
            <p>
              Fase: {checklistPhaseLabels[newer.phase]}.{' '}
              {newer.criterion ? `Criterio: ${nameOfCriterion(newer.criterion)}.` : 'Sin criterio.'}
            </p>
          </AlertDescription>
        </Alert>
      )}
      {error && !(newer && isItemChanged(error)) && <ChecklistProblem error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="h-11" disabled={saving || content.question.trim() === ''}>
          {saving ? 'Guardando…' : newer ? 'Guardar la mía' : 'Guardar pregunta'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          disabled={saving}
          onClick={newer ? onKeepNewer : onCancel}
        >
          {newer ? 'Dejar la guardada' : 'Cancelar'}
        </Button>
      </div>
    </form>
  );
}

function Choice({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {/* 16 px on a phone: with less, iOS zooms the page when the control takes the focus. */}
      <select
        id={id}
        className="h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-base md:text-sm"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </select>
    </div>
  );
}
