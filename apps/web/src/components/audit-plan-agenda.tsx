import { type AuditPlanContentDto, auditPlanLimits } from '@app/audits/contracts';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { planControlId } from '@/lib/plan-controls';

type AgendaRow = AuditPlanContentDto['agenda'][number];

const emptyRow: AgendaRow = {
  activity: '',
  auditee: '',
  auditor: '',
  date: '',
  startTime: '',
  endTime: '',
  place: '',
};

// In the order of the paper form.
const cells: { name: keyof AgendaRow; label: string; type?: 'date' | 'time' }[] = [
  { name: 'activity', label: 'Proceso o actividad' },
  { name: 'auditee', label: 'Auditado' },
  { name: 'auditor', label: 'Auditor' },
  { name: 'date', label: 'Fecha', type: 'date' },
  { name: 'startTime', label: 'Hora de inicio', type: 'time' },
  { name: 'endTime', label: 'Hora final', type: 'time' },
  { name: 'place', label: 'Lugar' },
];

interface AuditPlanAgendaProps {
  agenda: AgendaRow[];
  readOnly: boolean;
  errorOf: (row: AgendaRow, cell: keyof AgendaRow) => string | undefined;
  onChange: (agenda: AgendaRow[]) => void;
}

/** Who attends is text: people without an account take part too. */
export function AuditPlanAgenda({ agenda, readOnly, errorOf, onChange }: AuditPlanAgendaProps) {
  return (
    <div className="flex flex-col gap-4">
      {agenda.length === 0 && <p className="text-muted-foreground">Aún no hay actividades.</p>}
      {agenda.map((row, index) => (
        <fieldset key={index} className="flex flex-col gap-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">Actividad {index + 1}</legend>
          <div className="grid gap-3 sm:grid-cols-4">
            {cells.map(({ name, label, type }) => (
              <div key={name} className={name === 'activity' ? 'sm:col-span-2' : undefined}>
                <FormField
                  id={planControlId(`agenda.${String(index)}.${name}`)}
                  label={label}
                  optional
                  readOnly={readOnly}
                  {...(type ? { type } : { maxLength: auditPlanLimits.short })}
                  error={errorOf(row, name)}
                  value={row[name]}
                  onChange={(value) => {
                    onChange(agenda.with(index, { ...row, [name]: value }));
                  }}
                />
              </div>
            ))}
          </div>
          {!readOnly && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-end"
              aria-label={`Quitar actividad ${String(index + 1)}`}
              onClick={() => {
                onChange(agenda.toSpliced(index, 1));
              }}
            >
              Quitar
            </Button>
          )}
        </fieldset>
      ))}
      {!readOnly && (
        <Button
          id={planControlId('agenda')}
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={agenda.length >= auditPlanLimits.agenda}
          onClick={() => {
            onChange([...agenda, emptyRow]);
          }}
        >
          Agregar actividad
        </Button>
      )}
    </div>
  );
}
