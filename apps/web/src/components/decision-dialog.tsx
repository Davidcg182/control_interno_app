import { useMutation } from '@tanstack/react-query';
import { type ComponentType, type SubmitEvent, useId, useState } from 'react';
import { useAttemptKey } from '@/api/use-attempt-key';
import { RegulationProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface Decision {
  // Empty when the decision has no date.
  date: string;
  note: string;
}

interface DecisionDialogProps {
  action: string;
  title: string;
  warning: string;
  dateLabel?: string;
  noteLabel?: string;
  noteRequired?: boolean;
  noteMinLength?: number;
  submitLabel: string;
  variant?: 'default' | 'outline';
  decide: (decision: Decision, idempotencyKey: string) => Promise<unknown>;
  onDecided: () => Promise<unknown>;
  // The messages of the screen that asks.
  problem?: ComponentType<{ error: Error }>;
}

/** Approve, retire, annul or answer: nothing is sent before the person reads what it entails. */
export function DecisionDialog(props: DecisionDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={props.variant ?? 'outline'} size="sm">
          {props.action}
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DecisionForm
          {...props}
          onClose={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function DecisionForm({
  title,
  warning,
  dateLabel,
  noteLabel = 'Motivo',
  noteRequired = true,
  noteMinLength = 0,
  submitLabel,
  decide,
  onDecided,
  problem: Problem = RegulationProblem,
  onClose,
}: DecisionDialogProps & { onClose: () => void }) {
  const fieldId = useId();
  const attempt = useAttemptKey();
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const decision = useMutation({
    mutationFn: () => decide({ date, note }, attempt.keyFor([date, note])),
    onSuccess: async () => {
      onClose();
      await onDecided();
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    decision.mutate();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{warning}</DialogDescription>
      </DialogHeader>
      {dateLabel && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${fieldId}-date`}>{dateLabel}</Label>
          <Input
            id={`${fieldId}-date`}
            type="date"
            required
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
            }}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${fieldId}-note`}>{noteLabel}</Label>
        <Input
          id={`${fieldId}-note`}
          required={noteRequired}
          maxLength={500}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
        {noteMinLength > 0 && (
          <p className="text-sm text-muted-foreground">Al menos {noteMinLength} caracteres.</p>
        )}
      </div>
      {decision.isError && <Problem error={decision.error} />}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={decision.isPending} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={decision.isPending || note.trim().length < noteMinLength}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
