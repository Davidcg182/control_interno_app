import type { AuditPlanDto } from '@app/audits/contracts';
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import {
  auditPlanFormQueryOptions,
  auditPlanQueryOptions,
  planSuggestionsQueryOptions,
} from '@/api/audits';
import { ApprovePlanDialog } from '@/components/approve-plan-dialog';
import { AuditPlanProblem } from '@/components/audit-plan-problem';
import { ApprovedPlan, PreviousPlanVersions } from '@/components/audit-plan-versions';
import { Button } from '@/components/ui/button';
import { planControlId } from '@/lib/plan-controls';
import { missingBoxName } from '@/lib/plan-field-names';

interface AuditPlanApprovalProps {
  auditId: string;
  title: string;
  plan: AuditPlanDto;
  // What is approved is what is saved, which is not what is on the screen.
  unsaved: boolean;
}

/** Under the plan: approving it, its approved documents and the versions it replaced. */
export function AuditPlanApproval({ auditId, title, plan, unsaved }: AuditPlanApprovalProps) {
  const headingId = useId();
  const queryClient = useQueryClient();
  // Here and not in the dialogs: reading the plan again closes them, and this has to stay.
  const [refusal, setRefusal] = useState<Error | null>(null);
  // The plan first: once it is approved, the API refuses to read its suggestions.
  const readAgain = async () => {
    const { queryKey: planKey } = auditPlanQueryOptions(auditId);
    const { queryKey: suggestionsKey } = planSuggestionsQueryOptions(auditId);
    await queryClient.invalidateQueries({ queryKey: planKey, exact: true });
    const skipped = [
      hashKey(planKey),
      ...(queryClient.getQueryData(planKey)?.canEdit ? [] : [hashKey(suggestionsKey)]),
    ];
    await queryClient.invalidateQueries({
      queryKey: ['audits', auditId],
      predicate: ({ queryHash }) => !skipped.includes(queryHash),
    });
  };
  const shared = {
    auditId,
    plan,
    onDone: () => {
      setRefusal(null);
      return readAgain();
    },
    onOutdated: (error: Error) => {
      setRefusal(error);
      return readAgain();
    },
  };
  return (
    <>
      {(plan.canManage || plan.approval) && (
        <section aria-labelledby={headingId} className="flex max-w-xl flex-col gap-3">
          <h2 id={headingId} className="text-lg font-semibold">
            Aprobación del plan
          </h2>
          {refusal && <AuditPlanProblem error={refusal} />}
          {plan.approval ? (
            <ApprovedPlan {...shared} title={title} approval={plan.approval} />
          ) : (
            <DraftPlan {...shared} unsaved={unsaved} />
          )}
        </section>
      )}
      {plan.previousVersions.length > 0 && (
        <PreviousPlanVersions auditId={auditId} title={title} versions={plan.previousVersions} />
      )}
    </>
  );
}

interface DraftPlanProps {
  auditId: string;
  plan: AuditPlanDto;
  unsaved: boolean;
  onDone: () => Promise<unknown>;
  onOutdated: (error: Error) => Promise<unknown>;
}

function DraftPlan({ auditId, plan, unsaved, onDone, onOutdated }: DraftPlanProps) {
  const [approving, setApproving] = useState(false);
  const form = useQuery(auditPlanFormQueryOptions(auditId)).data;
  const provisional = form?.source === 'provisional';
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Al aprobarlo, el plan y sus normas quedan bloqueados y se habilita el paso siguiente.
      </p>
      {plan.missing.length > 0 && <MissingBoxes auditId={auditId} paths={plan.missing} />}
      {provisional && (
        <p className="text-sm">
          Para aprobar hace falta el formato oficial. El Jefe de Control lo carga en «Formatos».
        </p>
      )}
      {unsaved && <p className="text-sm">Guarda los cambios para aprobar el plan.</p>}
      <Button
        className="self-start"
        disabled={!form || provisional || unsaved || plan.missing.length > 0}
        onClick={() => {
          setApproving(true);
        }}
      >
        Aprobar plan
      </Button>
      {approving && form && (
        <ApprovePlanDialog
          auditId={auditId}
          plan={plan}
          signers={form.signers}
          onApproved={onDone}
          onOutdated={onOutdated}
          onClose={() => {
            setApproving(false);
          }}
        />
      )}
    </>
  );
}

function MissingBoxes({ auditId, paths }: { auditId: string; paths: string[] }) {
  const titleId = useId();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p id={titleId}>Falta para aprobar</p>
      <ul aria-labelledby={titleId} className="list-disc pl-5">
        {paths.map((path) => (
          <li key={path}>
            {path === 'referenceDocuments' ? (
              <Link to="/audits/$auditId/regulations" params={{ auditId }} className="underline">
                {missingBoxName(path)}
              </Link>
            ) : (
              <a
                href={`#${planControlId(path)}`}
                className="underline"
                onClick={(event) => {
                  event.preventDefault();
                  document.getElementById(planControlId(path))?.focus();
                }}
              >
                {missingBoxName(path)}
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
