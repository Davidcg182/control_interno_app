import { newId } from '@app/kernel/id';
import type { AuditPlanContent } from '../../domain/audit-plan.ts';
import type { DrawnSignature } from '../../domain/drawn-signature.ts';
import { completePlan } from '../../domain/testing/complete-plan.ts';
import type { AuditActor } from '../actor.ts';
import { addAuditParticipant } from '../add-audit-participant.ts';
import { addSignedPlanDocument } from '../add-signed-plan-document.ts';
import { approveAuditPlan, type ApproveAuditPlanInput } from '../approve-audit-plan.ts';
import { changeAuditRegulations } from '../change-audit-regulations.ts';
import { getAuditPlan } from '../get-audit-plan.ts';
import { saveAuditPlan } from '../save-audit-plan.ts';
import { startPlanVersion } from '../start-plan-version.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './in-memory-audits.ts';

export const drawnSignature: DrawnSignature = [
  [
    [20, 40],
    [300, 160],
  ],
];
export const signedPdf = new TextEncoder().encode('%PDF-1.7 firmado');
export const changeReason = 'Cambió el alcance de la auditoría';

/** An audit on LEY-87-1993, created on 2026-12-12, whose plan has everything to be approved. */
export async function plantPlanToApprove({ official = true }: { official?: boolean } = {}) {
  const audits = createInMemoryAudits({ now: () => new Date('2026-12-12T15:00:00Z') });
  const lead = plantAuditor(audits);
  const { entityId } = lead;
  const companion = plantAuditor(audits, { entityId });
  const assistant = plantAssistant(audits, { entityId });
  const head = plantHead(audits, { entityId });
  const auditId = await plantAudit(audits, { head, lead });
  for (const { userId } of [companion, assistant]) {
    await addAuditParticipant(audits, { actor: head, auditId, userId });
  }
  const plantVersion = (signatureFields?: string[]) =>
    audits.formsFake.plantVersion({
      entityId,
      code: 'FO-EM-03',
      formVersion: '02',
      effectiveFrom: '2026-01-01',
      ...(signatureFields ? { signatureFields } : {}),
    });
  const formVersionId = official ? plantVersion() : undefined;
  const changeNorms = (actor: AuditActor, add: string[], remove: string[] = []) =>
    changeAuditRegulations(audits, { actor, auditId, add, remove });
  const save = (revision: number, content: Partial<AuditPlanContent> = {}) =>
    saveAuditPlan(audits, {
      actor: lead,
      auditId,
      revision,
      content: { ...completePlan, ...content },
    });
  await changeNorms(head, ['LEY-87-1993']);
  await save(0);
  audits.store.activityEntries.length = 0;

  const planId = () => audits.store.plans.at(-1)?.id ?? '';
  const kept = () =>
    structuredClone([
      audits.store.plans,
      audits.store.planVersions,
      audits.store.audits,
      audits.store.activityEntries,
    ]);
  return {
    audits,
    lead,
    companion,
    assistant,
    head,
    entityId,
    auditId,
    formVersionId,
    plantVersion,
    changeNorms,
    save,
    planId,
    // What must not move when something is refused.
    kept,
    files: audits.planDocumentsFake.objects,
    entries: (action: string) => audits.store.activityEntries.filter((e) => e.action === action),
    approve: (overrides: Partial<ApproveAuditPlanInput> = {}) =>
      approveAuditPlan(audits, {
        actor: lead,
        auditId,
        approvalId: newId(),
        revision: 1,
        signatures: {},
        ...overrides,
      }),
    addSigned: (overrides: Partial<Parameters<typeof addSignedPlanDocument>[1]> = {}) =>
      addSignedPlanDocument(audits, {
        actor: lead,
        auditId,
        planId: planId(),
        documentId: newId(),
        bytes: signedPdf,
        ...overrides,
      }),
    startVersion: (overrides: Partial<Parameters<typeof startPlanVersion>[1]> = {}) =>
      startPlanVersion(audits, {
        actor: lead,
        auditId,
        planId: newId(),
        reason: changeReason,
        ...overrides,
      }),
    read: async (actor: AuditActor = lead) => {
      const found = await getAuditPlan(audits, { actor, auditId });
      if (!found.ok) throw new Error(found.error);
      return found.value;
    },
  };
}
