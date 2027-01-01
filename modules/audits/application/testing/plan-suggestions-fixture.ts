import { newId } from '@app/kernel/id';
import { type AuditPlanContent, emptyAuditPlan } from '../../domain/audit-plan.ts';
import { addAuditParticipant } from '../add-audit-participant.ts';
import { changeAuditRegulations } from '../change-audit-regulations.ts';
import { saveAuditPlan } from '../save-audit-plan.ts';
import { suggestAuditPlan } from '../suggest-audit-plan.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './in-memory-audits.ts';

export { testPlanDraft } from './test-plan-draft.ts';

export const law87 = 'LEY-87-1993';
export const decree1083 = 'DEC-1083-2015';

export const readyPlan: AuditPlanContent = {
  ...emptyAuditPlan,
  objective: 'Verificar la gestión del talento humano',
  scope: 'Vigencia 2026',
  auditedArea: 'Secretaría General',
  auditedProcess: 'Talento humano',
  processOwner: 'Marta Ruiz',
  otherNotified: 'Pedro Gómez',
};

/** An audit on one norm, led by lead, whose plan already has what the suggestions need. */
export async function plantReadyPlan(now = () => new Date('2026-12-12T15:00:00Z')) {
  const audits = createInMemoryAudits({ now });
  const lead = plantAuditor(audits);
  const { entityId } = lead;
  const companion = plantAuditor(audits, { entityId });
  const assistant = plantAssistant(audits, { entityId });
  const head = plantHead(audits, { entityId });
  const auditId = await plantAudit(audits, { head, lead });
  for (const { userId } of [companion, assistant]) {
    await addAuditParticipant(audits, { actor: head, auditId, userId });
  }
  await changeAuditRegulations(audits, { actor: head, auditId, add: [law87], remove: [] });
  await saveAuditPlan(audits, { actor: lead, auditId, revision: 0, content: readyPlan });
  const suggest = (overrides: Partial<Parameters<typeof suggestAuditPlan>[1]> = {}) =>
    suggestAuditPlan(audits, { actor: lead, auditId, proposalId: newId(), ...overrides });
  return { audits, lead, companion, assistant, head, entityId, auditId, suggest };
}
