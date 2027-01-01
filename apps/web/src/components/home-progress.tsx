import type { AuditOverviewDto } from '@app/audits/contracts';
import type { EntityRegulationRequestDto } from '@app/regulations/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { auditRoleLabel, auditStepsInOrder, formatAuditDate, stepLabel } from '@/api/audits';
import { emailStatusLabel, memberStateLabel } from '@/api/team';
import type { HomeSummary } from '@/api/use-home-summary';
import { HomeList } from '@/components/home-list';
import { RegulationsLoadProblem } from '@/components/regulation-problem';
import { requestStatusNames } from '@/components/request-text';
import { requestsToFollow, splitInvitations } from '@/lib/home-summary';

const linkStyle = 'font-medium underline underline-offset-4';

export function HomeProgress({ summary }: { summary: HomeSummary }) {
  const titleId = useId();
  const { audits, team, requests } = summary;
  const asked = [audits, team, requests].filter((query) => query.isEnabled);
  if (asked.length === 0) return null;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-lg font-semibold">
        Cómo va
      </h2>
      {asked.some((query) => query.isPending) && <p className="text-muted-foreground">Cargando…</p>}
      {requests.isError && (
        <RegulationsLoadProblem
          title="No se pudieron cargar las solicitudes de normas."
          error={requests.error}
        />
      )}
      {audits.data && <AuditsByStep overview={audits.data} />}
      <HomeList
        title="Invitaciones sin aceptar"
        items={splitInvitations(team.data?.members ?? []).waiting.map((member) => ({
          key: member.userId,
          link: (
            <Link to="/team" className={linkStyle}>
              {member.displayName}
            </Link>
          ),
          details: [
            memberStateLabel(member),
            !member.expired &&
              member.invitationExpiresAt !== null &&
              `Vence el ${formatAuditDate(member.invitationExpiresAt)}`,
            emailStatusLabel(member),
          ],
        }))}
      />
      <HomeList
        title="Solicitudes de normas"
        items={requestsToFollow(requests.data?.requests ?? [], new Date()).map((request) => ({
          key: request.id,
          link: (
            <Link to="/regulations" className={linkStyle}>
              {request.norm}
            </Link>
          ),
          details: requestTexts(request),
        }))}
      />
    </section>
  );
}

const requestTexts = ({ status, requestedAt, response }: EntityRegulationRequestDto) =>
  status === 'pending'
    ? ['Sin respuesta', `Enviada el ${formatAuditDate(requestedAt)}`]
    : [requestStatusNames[status], response ? `Respuesta: ${response}` : null];

// null: every step is completed.
const groupsInOrder = [...auditStepsInOrder, null];

function AuditsByStep({ overview: { audits, truncated } }: { overview: AuditOverviewDto }) {
  if (audits.length === 0)
    return <p className="text-muted-foreground">Aún no tienes auditorías.</p>;
  return (
    <>
      {truncated && (
        <p className="text-sm text-muted-foreground">
          Solo se cuentan las {audits.length} auditorías más recientes.
        </p>
      )}
      {groupsInOrder.map((step) => {
        const inStep = audits.filter((audit) => audit.currentStep === step);
        const name = step === null ? 'Completadas' : stepLabel(step);
        return (
          <HomeList
            key={step}
            title={`${name}: ${String(inStep.length)}`}
            items={inStep.map(({ id, title, role, canAct, plan }) => ({
              key: id,
              link: (
                <Link to="/audits/$auditId" params={{ auditId: id }} className={linkStyle}>
                  {title}
                </Link>
              ),
              details: [
                auditRoleLabel(role),
                !canAct && plan.status !== 'approved' && 'El plan lo termina el líder',
              ],
            }))}
          />
        );
      })}
    </>
  );
}
