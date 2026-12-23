import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReminderDto } from '@app/platform/contracts';
import { ApiProblem } from '@/api/client';
import {
  completeReminder,
  reminderNoticesKey,
  reminderQueryOptions,
  type ReminderSubjectRef,
  scheduleReminder,
} from '@/api/reminders';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { formatDay } from '@/lib/format-day';

const earlyNoticeOptions = [
  { days: 1, label: '1 día antes' },
  { days: 2, label: '2 días antes' },
] as const;

// The API decides with the date in Colombia; min only guides the native picker.
function tomorrow(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function errorText(error: unknown): string {
  if (error instanceof ApiProblem && error.code === 'due_date_not_in_future') {
    return 'La fecha debe ser posterior a hoy.';
  }
  if (error instanceof ApiProblem && error.code === 'validation_failed') {
    return 'Revisa la fecha y el aviso previo.';
  }
  return 'No se pudo guardar el recordatorio. Intenta de nuevo.';
}

/** Button and modal to schedule, reschedule or complete the actor's reminder on a subject. */
export function ReminderDialog({ subject }: { subject: ReminderSubjectRef }) {
  const [open, setOpen] = useState(false);
  const reminder = useQuery(reminderQueryOptions(subject));
  if (reminder.isPending || reminder.isError) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="self-start">
          {reminder.data
            ? `Recordatorio: vence el ${formatDay(reminder.data.dueOn)}`
            : 'Programar recordatorio'}
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <ReminderForm
          subject={subject}
          reminder={reminder.data}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ReminderForm({
  subject,
  reminder,
  onDone,
}: {
  subject: ReminderSubjectRef;
  reminder: ReminderDto | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [dueOn, setDueOn] = useState(reminder?.dueOn ?? '');
  const [earlyNoticeDays, setEarlyNoticeDays] = useState<1 | 2>(reminder?.earlyNoticeDays ?? 1);
  const subjectKey = reminderQueryOptions(subject).queryKey;
  const afterChange = (saved: ReminderDto | null) => {
    queryClient.setQueryData(subjectKey, saved);
    void queryClient.invalidateQueries({ queryKey: reminderNoticesKey, exact: true });
    onDone();
  };
  const save = useMutation({
    mutationFn: () => scheduleReminder(subject, { dueOn, earlyNoticeDays }),
    onSuccess: afterChange,
  });
  const complete = useMutation({
    mutationFn: () => completeReminder(subject),
    onSuccess: () => {
      afterChange(null);
    },
  });
  const busy = save.isPending || complete.isPending;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>Recordatorio</DialogTitle>
        <DialogDescription>Te avisaremos antes de la fecha que elijas.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Label htmlFor="reminder-due-on">Fecha</Label>
        <Input
          id="reminder-due-on"
          type="date"
          required
          min={tomorrow()}
          value={dueOn}
          onChange={(event) => {
            setDueOn(event.target.value);
          }}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Aviso previo</legend>
        {earlyNoticeOptions.map((option) => (
          <Label key={option.days} className="font-normal">
            <input
              type="radio"
              name="early-notice-days"
              checked={earlyNoticeDays === option.days}
              onChange={() => {
                setEarlyNoticeDays(option.days);
              }}
            />
            {option.label}
          </Label>
        ))}
      </fieldset>
      {(save.isError || complete.isError) && (
        <Alert variant="destructive">
          <AlertDescription>
            {save.isError
              ? errorText(save.error)
              : 'No se pudo marcar como hecho. Intenta de nuevo.'}
          </AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        {reminder && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              complete.mutate();
            }}
          >
            Marcar como hecho
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={busy} onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" disabled={busy}>
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}
