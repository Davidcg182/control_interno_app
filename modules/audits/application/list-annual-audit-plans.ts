import { err, ok, type Result } from '@app/kernel/result';
import { type AnnualPlanVersion, latestLiveOf } from '../domain/annual-audit-plan.ts';
import type { AuditActor } from './actor.ts';
import type { AnnualAuditPlanRepository, AuditAccessPolicy, AuditTeamDirectory } from './ports.ts';

export const annualPlanStatuses = ['effective', 'superseded', 'annulled'] as const;
export type AnnualPlanStatus = (typeof annualPlanStatuses)[number];

// Who did something and when. A disabled user has no name in the team.
interface Signed {
  displayName: string | null;
  at: Date;
}

export interface AnnualPlanVersionView extends Signed {
  id: string;
  version: number;
  status: AnnualPlanStatus;
  annullable: boolean;
  annulment: (Signed & { reason: string }) | null;
}

export interface AnnualAuditPlansView {
  // The last year first, and in each one the last version first.
  years: { year: number; versions: AnnualPlanVersionView[] }[];
}

export async function listAnnualAuditPlans(
  deps: {
    annualPlans: AnnualAuditPlanRepository;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  { actor }: { actor: AuditActor },
): Promise<Result<AnnualAuditPlansView, 'forbidden'>> {
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:annual_plan:read')) return err('forbidden');
  const versions = await deps.annualPlans.list(entityId);
  const team = versions.length > 0 ? await deps.team.listActive(entityId) : [];
  const names = new Map(team.map((m) => [m.userId, m.displayName]));
  const signed = (userId: string, at: Date): Signed => ({
    displayName: names.get(userId) ?? null,
    at,
  });
  const viewsOf = (history: readonly AnnualPlanVersion[]): AnnualPlanVersionView[] => {
    const effectiveId = latestLiveOf(history)?.id;
    return history
      .toSorted((a, b) => b.version - a.version)
      .map(({ id, version, uploadedBy, uploadedAt, annulment }) => ({
        id,
        version,
        status: annulment ? 'annulled' : id === effectiveId ? 'effective' : 'superseded',
        annullable: id === effectiveId,
        ...signed(uploadedBy, uploadedAt),
        annulment: annulment && {
          reason: annulment.reason,
          ...signed(annulment.annulledBy, annulment.annulledAt),
        },
      }));
  };
  const years = [...new Set(versions.map((v) => v.year))].toSorted((a, b) => b - a);
  return ok({
    years: years.map((year) => ({
      year,
      versions: viewsOf(versions.filter((v) => v.year === year)),
    })),
  });
}
