import type { AuditType } from '../domain/audit.ts';
import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditPlanContent } from '../domain/audit-plan.ts';
import type { ChecklistItemContent, PdcaPhase } from '../domain/checklist.ts';
import { phaseFieldOf } from '../domain/checklist-form.ts';
import { namesByRole, regulationTitles } from './audit-document-parts.ts';
import type { AuditFormValues, AuditTeamMember, AvailableRegulation } from './ports.ts';

// The rows of the paper form: the ones without a question stay blank, to be written by hand.
const rowsOfPhase: Record<PdcaPhase, number> = { plan: 9, do: 7, check: 7, act: 7 };

const auditTypeNames: Record<AuditType, string> = {
  internal_control: 'Control Interno de Gestión',
  quality: 'Calidad',
  occupational_health_safety: 'Seguridad y Salud en el Trabajo',
};

export function checklistValues(audit: {
  type: AuditType;
  participants: readonly { userId: string; role: AuditParticipantRole }[];
  team: readonly AuditTeamMember[];
  available: readonly AvailableRegulation[];
  plan: AuditPlanContent;
  items: readonly ChecklistItemContent[];
}): AuditFormValues {
  const { auditNumber, auditedArea, auditedProcess, processOwner, criteria } = audit.plan;
  const namesOf = namesByRole(audit);
  const rowsOf = (phase: PdcaPhase) => {
    const questions = audit.items.filter((i) => i.phase === phase).map((i) => i.question);
    const length = Math.max(questions.length, rowsOfPhase[phase]);
    return Array.from({ length }, (_, row) => ({
      startsPhase: row === 0,
      question: questions[row] ?? '',
    }));
  };
  return {
    auditType: auditTypeNames[audit.type],
    auditNumber,
    // The day it is finished, which is not yet done in the app (F2-05).
    date: '',
    auditedArea,
    auditedProcess,
    processOwner,
    criteria: regulationTitles(audit.available).linesOf(criteria),
    leadAuditor: namesOf('lead_auditor'),
    companionAuditors: namesOf('auditor'),
    [phaseFieldOf.plan]: rowsOf('plan'),
    [phaseFieldOf.do]: rowsOf('do'),
    [phaseFieldOf.check]: rowsOf('check'),
    [phaseFieldOf.act]: rowsOf('act'),
  };
}
