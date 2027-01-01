import type { AuditOverviewDto } from '@app/audits/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { emailStatusLabel, memberStateLabel } from '@/api/team';
import type { HomeSummary } from '@/api/use-home-summary';
import { HomeList, type HomeItem } from '@/components/home-list';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { formatDay } from '@/lib/format-day';
import { dayInColombia, entitiesAsking, formsToUpload, splitInvitations } from '@/lib/home-summary';
import { signerList } from '@/lib/plan-signers';

type Audit = AuditOverviewDto['audits'][number];

const linkStyle = 'font-medium underline underline-offset-4';

export function HomeTasks({ summary }: { summary: HomeSummary }) {
  const titleId = useId();
  const { audits, team, forms, pendingRequests } = summary;
  const asked = Object.values(summary).filter((query) => query.isEnabled);
  const toDo = audits.data?.audits.filter(isToDo) ?? [];
  const asks = pendingRequests.data?.requests ?? [];
  const groups: { title: string; items: HomeItem[] }[] = [
    {
      title: 'Lideras tú',
      items: toDo.filter((a) => a.role === 'lead_auditor').map((a) => auditItem(a)),
    },
    {
      title: 'A cargo de otro auditor',
      items: toDo.filter((a) => a.role !== 'lead_auditor').map((a) => auditItem(a)),
    },
    {
      title: 'Equipo',
      items: splitInvitations(team.data?.members ?? []).toFix.map((member) => ({
        key: member.userId,
        link: (
          <Link to="/team" className={linkStyle}>
            {member.displayName}
          </Link>
        ),
        details: [member.expired ? memberStateLabel(member) : emailStatusLabel(member)],
      })),
    },
    {
      title: 'Formatos',
      items: (forms.data ? formsToUpload(forms.data) : []).map(({ code, title }) => ({
        key: code,
        link: (
          <Link to="/form-templates" className={linkStyle}>
            {code} · {title}
          </Link>
        ),
        details: ['Falta cargar el formato oficial'],
      })),
    },
    {
      title: 'Normas',
      items:
        asks.length === 0
          ? []
          : [
              {
                key: 'requests',
                link: (
                  <Link to="/regulations" className={linkStyle}>
                    {asks.length === 1
                      ? '1 solicitud de normas por responder'
                      : `${String(asks.length)} solicitudes de normas por responder`}
                  </Link>
                ),
                details: [entitiesAsking(asks)],
              },
            ],
    },
  ];
  if (asked.length === 0) return null;
  const isEmpty = groups.every(({ items }) => items.length === 0);
  const failed = asked.some((query) => query.isError);
  // Also while it reads again: what it has may be from before the last change.
  const loading = asked.some((query) => (isEmpty ? query.isFetching : query.isPending));
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-lg font-semibold">
        Por hacer
      </h2>
      {audits.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las auditorías."
          error={audits.error}
        />
      )}
      {team.isError && (
        <RegulationsLoadProblem title="No se pudo cargar el equipo." error={team.error} />
      )}
      {forms.isError && (
        <RegulationsLoadProblem title="No se pudieron cargar los formatos." error={forms.error} />
      )}
      {pendingRequests.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las solicitudes por responder."
          error={pendingRequests.error}
        />
      )}
      {groups.map(({ title, items }) => (
        <HomeList key={title} title={title} items={items} />
      ))}
      {loading && <p className="text-muted-foreground">Cargando…</p>}
      {!loading && isEmpty && (
        <p className="text-muted-foreground">
          {failed ? 'No hay pendientes en lo que se pudo cargar.' : 'Estás al día.'}
        </p>
      )}
    </section>
  );
}

const isToDo = ({ canAct, plan }: Audit) =>
  canAct && (plan.status !== 'approved' || plan.pendingSignatures.length > 0);

function auditItem({ id, title, role, leadName, plan }: Audit): HomeItem {
  return {
    key: id,
    link: (
      <Link to="/audits/$auditId/plan" params={{ auditId: id }} className={linkStyle}>
        {title}
      </Link>
    ),
    details: [
      startText(plan.start),
      ...(plan.status === 'approved' ? [signaturesText(plan)] : approvalTexts(plan)),
      role !== 'lead_auditor' && (leadName === null ? 'Líder sin acceso' : `Líder: ${leadName}`),
    ],
  };
}

function approvalTexts({ status, regulationsMissing, missingBoxes }: Audit['plan']) {
  const isComplete = !regulationsMissing && missingBoxes === 0;
  return [
    status === 'to_reapprove' ? 'Plan por aprobar de nuevo' : !isComplete && 'Plan sin aprobar',
    regulationsMissing && 'Faltan las normas',
    missingBoxes > 0 &&
      (missingBoxes === 1 ? 'Falta 1 casilla' : `Faltan ${String(missingBoxes)} casillas`),
    isComplete && 'Completo, sin aprobar',
  ];
}

const signaturesText = ({ pendingSignatures }: Audit['plan']) =>
  `${pendingSignatures.length === 1 ? 'Falta' : 'Faltan'} ${signerList(pendingSignatures, 'la firma ')}`;

function startText(start: Audit['plan']['start']): string | null {
  if (!start) return null;
  if (start.alert === 'overdue') return `Debía empezar el ${formatDay(start.date)}`;
  return start.date === dayInColombia(new Date())
    ? 'Empieza hoy'
    : `Empieza el ${formatDay(start.date)}`;
}
