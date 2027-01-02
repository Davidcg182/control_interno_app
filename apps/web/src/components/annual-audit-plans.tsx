import { type AnnualAuditPlansDto, annualPlanReasonLimits } from '@app/audits/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import {
  annualAuditPlansQueryOptions,
  annulAnnualAuditPlan,
  downloadAnnualAuditPlan,
} from '@/api/annual-audit-plans';
import { useActor } from '@/api/session';
import { AnnualAuditPlanForm } from '@/components/annual-audit-plan-form';
import { AnnualAuditPlanProblem } from '@/components/annual-audit-plan-problem';
import { DecisionDialog } from '@/components/decision-dialog';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import { saveFile } from '@/lib/save-file';
import { whoAndWhen } from '@/lib/who-and-when';

type Year = AnnualAuditPlansDto['years'][number];
type Version = Year['versions'][number];

const statusNames: Record<Version['status'], string> = {
  effective: 'Vigente',
  superseded: 'Reemplazada',
  annulled: 'Anulada',
};

/** Only for who has audits:annual_plan:read: it asks for the plans as soon as it is shown. */
export function AnnualAuditPlans() {
  const titleId = useId();
  const { capabilities } = useActor();
  const plans = useQuery(annualAuditPlansQueryOptions);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h1 id={titleId} className="text-2xl font-semibold">
        Plan anual
      </h1>
      {plans.isPending && <p className="text-muted-foreground">Cargando el plan anual…</p>}
      {plans.isError && (
        <RegulationsLoadProblem title="No se pudo cargar el plan anual." error={plans.error} />
      )}
      {plans.data && (
        <>
          {plans.data.years.length === 0 ? (
            <p className="text-muted-foreground">
              Aún no has cargado el plan anual. Es opcional: puedes crear auditorías sin él.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {plans.data.years.map((year) => (
                <YearPlan key={year.year} {...year} />
              ))}
            </ul>
          )}
          {capabilities.includes('audits:annual_plan:register') && (
            <AnnualAuditPlanForm years={plans.data.years} />
          )}
        </>
      )}
    </section>
  );
}

function YearPlan({ year, versions }: Year) {
  const historyId = useId();
  const [open, setOpen] = useState(false);
  const effective = versions.find(({ status }) => status === 'effective');
  const earlier = versions.filter((version) => version !== effective);
  return (
    <li className="flex flex-col gap-3 rounded-lg border p-4">
      {effective ? (
        <VersionRow
          year={year}
          version={effective}
          title={`${String(year)} · Versión ${String(effective.version)} · Vigente`}
          next={earlier.find(({ status }) => status === 'superseded')}
        />
      ) : (
        <p className="font-medium">{year} · Sin plan vigente</p>
      )}
      {earlier.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={open}
          aria-controls={historyId}
          aria-label={`${open ? 'Ocultar' : 'Ver'} historial de ${String(year)}`}
          onClick={() => {
            setOpen((shown) => !shown);
          }}
        >
          {open ? 'Ocultar historial' : 'Ver historial'}
        </Button>
      )}
      {open && (
        <ul
          id={historyId}
          aria-label={`Historial de ${String(year)}`}
          className="flex flex-col divide-y border-t"
        >
          {earlier.map((version) => (
            <li key={version.id} className="py-3">
              <VersionRow
                year={year}
                version={version}
                title={`Versión ${String(version.version)} · ${statusNames[version.status]}`}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function VersionRow({
  year,
  version: { id, version, annullable, annulment, ...uploaded },
  title,
  next,
}: {
  year: number;
  version: Version;
  title: string;
  // The one that governs again if this one is annulled.
  next?: Version | undefined;
}) {
  const queryClient = useQueryClient();
  const { capabilities } = useActor();
  const name = `la versión ${String(version)} de ${String(year)}`;
  const download = useMutation({
    mutationFn: () => downloadAnnualAuditPlan(id),
    onSuccess: (file) => {
      saveFile(file, `plan-anual-${String(year)}-v${String(version)}.pdf`);
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="font-medium">{title}</p>
          <p className="text-sm text-muted-foreground">La subió {whoAndWhen(uploaded)}</p>
          {annulment && (
            <div className="text-sm">
              <p>La anuló {whoAndWhen(annulment)}</p>
              <p className="break-words">Motivo: {annulment.reason}</p>
            </div>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-label={`Descargar ${name}`}
          disabled={download.isPending}
          onClick={() => {
            download.mutate();
          }}
        >
          Descargar
        </Button>
        {annullable && capabilities.includes('audits:annual_plan:annul') && (
          <DecisionDialog
            action={`Anular ${name}`}
            title={`Anular ${name}`}
            warning={`Úsalo si se subió por error. ${
              next
                ? `Volverá a regir la versión ${String(next.version)}.`
                : 'El año quedará sin plan vigente.'
            } La versión anulada sigue en el historial.`}
            noteMinLength={annualPlanReasonLimits.min}
            submitLabel="Anular versión"
            problem={AnnualAuditPlanProblem}
            decide={async ({ note }) => {
              const plans = await annulAnnualAuditPlan(id, note);
              queryClient.setQueryData(annualAuditPlansQueryOptions.queryKey, plans);
            }}
            onDecided={() => Promise.resolve()}
          />
        )}
      </div>
      {download.isError && <AnnualAuditPlanProblem error={download.error} />}
    </div>
  );
}
