import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { auditPlanForm, signatureFieldOf } from '../domain/audit-plan-form.ts';
import {
  checkSignature,
  type DrawnSignature,
  type PlanSigner,
  planSigners,
} from '../domain/drawn-signature.ts';
import { type ApprovalRefusal, approvePlan } from '../domain/plan-approval.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import { type AuditFormRequestDeps, formRequestOf } from './audit-form-request.ts';
import { auditPlanValues } from './audit-plan-document.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditFormFailure,
  AuditFormInUse,
  AuditForms,
  AuditPlanDocuments,
  AuditRegulations,
  AuditTeamDirectory,
} from './ports.ts';
import { recordAuditEvent } from './record-audit-event.ts';

export interface ApproveAuditPlanInput {
  actor: AuditActor;
  auditId: string;
  // The same one in every attempt of a request.
  approvalId: string;
  // The one that was read before approving.
  revision: number;
  signatures: Readonly<Partial<Record<PlanSigner, DrawnSignature>>>;
  correlationId?: string;
}

export type ApproveAuditPlanResult =
  | Result<
      undefined,
      | 'forbidden'
      | 'not_found'
      | 'signature_empty'
      | 'official_form_required'
      | 'signature_not_in_form'
      | AuditFormFailure
    >
  | ApprovalRefusal;

function checkForm(
  form: AuditFormInUse,
  signers: readonly PlanSigner[],
): Result<string, 'official_form_required' | 'signature_not_in_form'> {
  if (form.source !== 'official') return err('official_form_required');
  return signers.every((signer) => form.signatureFields.includes(signatureFieldOf[signer]))
    ? ok(form.versionId)
    : err('signature_not_in_form');
}

// The document is made before anything is locked, and the requirements are checked again with the
// audit locked. If that refuses, the file stays without a row and nobody reaches it.
// Why in this order: docs/diseno/033-F1-08-aprobacion-firma.md.
export async function approveAuditPlan(
  deps: AuditFormRequestDeps & {
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    team: AuditTeamDirectory;
    forms: AuditForms;
    planDocuments: AuditPlanDocuments;
    today: () => string;
  },
  input: ApproveAuditPlanInput,
): Promise<ApproveAuditPlanResult> {
  const { actor, auditId, approvalId, revision, signatures, correlationId } = input;
  const { entityId, userId } = actor;
  const where = { entityId, auditId, correlationId };
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;

  const versions = await deps.audits.findPlanVersions(entityId, auditId);
  const repeated = versions.find((v) => v.approval?.id === approvalId);
  if (repeated?.approval) {
    const document = repeated.documents.find((d) => d.kind === 'approved');
    await recordAuditEvent(
      deps,
      approvalEvent(approvalId, repeated.approval.approvedBy, repeated.id, document?.id ?? ''),
      where,
    );
    return ok(undefined);
  }

  const signers = planSigners.filter((signer) => signatures[signer] !== undefined);
  for (const signer of signers) {
    const checked = checkSignature(signatures[signer] ?? []);
    if (!checked.ok) return checked;
  }
  const chosen = await deps.audits.findSelection(entityId, auditId);
  const plan = await deps.audits.findPlan(entityId, auditId);
  const chosenCodes = chosen.map((r) => r.code);
  const { completedSteps } = audit.value;
  const read = { revision, chosenCodes };
  const allowed = approvePlan({ plan, chosenCodes, completedSteps }, read);
  if (!allowed.ok) return allowed;
  // Without a plan every box is empty, which was refused above.
  if (!plan) return err('not_found');

  const request = await formRequestOf(deps, entityId, audit.value, auditPlanForm.code);
  const described = checkForm(await deps.forms.describe(request), signers);
  if (!described.ok) return described;
  const available = await deps.regulations.listAvailable({ asOf: deps.today() });
  const rendered = await deps.forms.render({
    ...request,
    values: auditPlanValues({
      participants: await deps.audits.listParticipants(entityId, auditId),
      team: await deps.team.listActive(entityId),
      chosen,
      available,
      content: plan.content,
      approvedOn: deps.today(),
    }),
    signatures: Object.fromEntries(
      signers.map((signer) => [signatureFieldOf[signer], signatures[signer] ?? []]),
    ),
    output: 'pdf',
  });
  if (!rendered.ok) return rendered;
  // The version may have been annulled since it was described.
  const form = checkForm(rendered.value.form, signers);
  if (!form.ok) return form;
  if (form.value !== request.pinnedVersionId) {
    await deps.audits.pinFormVersion(entityId, auditId, request.code, form.value);
  }

  // A new id each time: two PDF of the same plan are not the same bytes, and nothing is overwritten.
  const documentId = newId();
  const file = await deps.planDocuments.put(
    { entityId, auditId, planId: plan.id, documentId },
    rendered.value.bytes,
  );
  const versionOf = new Map(available.map((r) => [r.code, r.versionId]));
  const approved = await deps.audits.approvePlan<ApprovalRefusal>(
    entityId,
    auditId,
    {
      id: approvalId,
      planId: plan.id,
      approvedBy: userId,
      formVersionId: form.value,
      regulationVersions: Object.fromEntries(
        chosenCodes.map((code) => [code, versionOf.get(code) ?? null]),
      ),
      document: { ...file, id: documentId, signatures: signers },
    },
    (state) => {
      const again = approvePlan(state, read);
      // Another version, which begins with the same revision numbers.
      return again.ok && state.plan?.id !== plan.id ? err('plan_changed') : again;
    },
  );
  if (!approved.ok) return approved;
  await recordAuditEvent(deps, approvalEvent(approvalId, userId, plan.id, documentId), where);
  return ok(undefined);
}

const approvalEvent = (id: string, recordedBy: string, planId: string, documentId: string) =>
  ({ id, recordedBy, action: 'audits:plan:approved', details: { planId, documentId } }) as const;
