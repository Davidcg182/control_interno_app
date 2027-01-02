import {
  type AnnualAuditPlansDto,
  firstAnnualPlanYear,
  maxAnnualPlanBytes,
} from '@app/audits/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import { annualAuditPlansQueryOptions, uploadAnnualAuditPlan } from '@/api/annual-audit-plans';
import { fileIdentity } from '@/api/uploads';
import { useAttemptKey } from '@/api/use-attempt-key';
import { AnnualAuditPlanProblem } from '@/components/annual-audit-plan-problem';
import { FileField } from '@/components/file-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function AnnualAuditPlanForm({ years }: { years: AnnualAuditPlansDto['years'] }) {
  const queryClient = useQueryClient();
  const yearId = useId();
  const attempt = useAttemptKey();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [file, setFile] = useState<File | null>(null);
  // A new round empties the file field.
  const [round, setRound] = useState(0);
  const tooLarge = file !== null && file.size > maxAnnualPlanBytes;
  const replaced = years
    .find((listed) => String(listed.year) === year)
    ?.versions.find(({ status }) => status === 'effective');
  const upload = useMutation({
    mutationFn: (chosen: File) =>
      uploadAnnualAuditPlan(year, chosen, attempt.keyFor([year, fileIdentity(chosen)])),
    onSuccess: (plans) => {
      attempt.reset();
      setFile(null);
      setRound((n) => n + 1);
      queryClient.setQueryData(annualAuditPlansQueryOptions.queryKey, plans);
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (file) upload.mutate(file);
  };
  return (
    <form className="flex max-w-xl flex-col gap-4" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor={yearId}>Año</Label>
        <Input
          id={yearId}
          type="number"
          className="w-28"
          required
          min={firstAnnualPlanYear}
          max={thisYear + 1}
          value={year}
          onChange={(event) => {
            upload.reset();
            setYear(event.target.value);
          }}
        />
        {replaced && (
          <p className="text-sm text-muted-foreground">
            Reemplaza la versión {replaced.version}, que queda en el historial.
          </p>
        )}
      </div>
      <FileField
        key={round}
        label="Archivo del plan (.pdf)"
        hint="Un solo PDF por año, con todas las auditorías."
        extension=".pdf"
        onChange={(chosen) => {
          upload.reset();
          setFile(chosen);
        }}
      />
      {tooLarge && (
        <p role="alert" className="text-sm text-destructive">
          El archivo es demasiado grande. El máximo es 20 MB.
        </p>
      )}
      {upload.isError && <AnnualAuditPlanProblem error={upload.error} />}
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        disabled={!file || tooLarge || upload.isPending}
      >
        {upload.isPending ? 'Subiendo…' : 'Subir plan anual'}
      </Button>
    </form>
  );
}
