import type { AuditPlanView } from '@app/audits/application';
import type { AuditPlanDto } from '@app/audits/contracts';

export const signedDto = <T extends { at: Date }>(signed: T) => ({
  ...signed,
  at: signed.at.toISOString(),
});

export const planDto = (plan: AuditPlanView): AuditPlanDto => ({
  ...plan,
  content: {
    ...plan.content,
    criteria: [...plan.content.criteria],
    agenda: [...plan.content.agenda],
  },
  lastChange: plan.lastChange && signedDto(plan.lastChange),
  approval: plan.approval && {
    ...signedDto(plan.approval),
    documents: plan.approval.documents.map(signedDto),
  },
  previousVersions: plan.previousVersions.map((version) => ({
    ...version,
    annulment: signedDto(version.annulment),
    documents: version.documents.map(signedDto),
  })),
});
