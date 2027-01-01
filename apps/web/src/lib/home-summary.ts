import type { FormTemplateListDto, TeamDto } from '@app/platform/contracts';
import type {
  EntityRegulationRequestDto,
  PendingRegulationRequestDto,
} from '@app/regulations/contracts';

/** The invitations this person has to do something about, and the ones that only wait. */
export function splitInvitations(members: TeamDto['members']) {
  const invited = members.filter((m) => m.status === 'invited');
  const isToFix = (m: TeamDto['members'][number]) =>
    m.manageable && (m.expired || m.emailStatus === 'failed');
  return { toFix: invited.filter(isToFix), waiting: invited.filter((m) => !isToFix(m)) };
}

const daysAnsweredIsShown = 15;

/** The ones without an answer, and the ones answered lately: nobody records who read them. */
export function requestsToFollow(requests: EntityRegulationRequestDto[], now: Date) {
  const since = now.getTime() - daysAnsweredIsShown * 86_400_000;
  const isRecentAnswer = ({ status, closedAt }: EntityRegulationRequestDto) =>
    (status === 'fulfilled' || status === 'rejected') &&
    closedAt !== undefined &&
    Date.parse(closedAt) >= since;
  return [
    ...requests.filter((r) => r.status === 'pending'),
    ...requests.filter((r) => isRecentAnswer(r)),
  ];
}

export const formsToUpload = ({ baseForms, formTemplates }: FormTemplateListDto) =>
  baseForms.filter(
    ({ code }) =>
      !formTemplates.some(
        (t) => t.code === code && t.versions.some((v) => v.status === 'effective'),
      ),
  );

const listFormat = new Intl.ListFormat('es-CO');

/** Such as «Alcaldía (2) y Gobernación (1)». */
export function entitiesAsking(requests: PendingRegulationRequestDto[]): string {
  const byEntity = Map.groupBy(requests, (r) => r.entityId);
  return listFormat.format(
    [...byEntity.values()].map((own) => `${own[0]?.entityName ?? ''} (${String(own.length)})`),
  );
}

const colombianDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' });

/** YYYY-MM-DD in Colombia. */
export const dayInColombia = (now: Date): string => colombianDay.format(now);
