import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import { plantPlanToApprove, signedPdf } from './testing/plan-approval-fixture.ts';

const added = 'audits:plan:signed_document_added';

async function setup() {
  const plan = await plantPlanToApprove();
  await plan.approve();
  return plan;
}

describe('the signed document of an approved plan (CA8)', () => {
  it('settles the missing signatures, and another one corrects it without deleting it', async () => {
    const plan = await setup();
    expect((await plan.read()).approval?.pendingSignatures).toEqual([
      'lead_auditor',
      'process_owner',
    ]);
    const [first, second] = [newId(), newId()];

    expect((await plan.addSigned({ documentId: first, correlationId: 'corr-0001' })).ok).toBe(true);
    expect((await plan.addSigned({ documentId: second, actor: plan.head })).ok).toBe(true);

    const { approval } = await plan.read();
    expect(approval?.pendingSignatures).toEqual([]);
    expect(approval?.documents.map((d) => d.id).slice(0, 2)).toEqual([second, first]);
    expect(approval?.documents.map((d) => d.kind)).toEqual(['signed', 'signed', 'approved']);
    expect(plan.entries(added)).toHaveLength(2);
    expect(plan.entries(added)[0]).toEqual({
      id: first,
      entityId: plan.entityId,
      recordedBy: plan.lead.userId,
      origin: 'user',
      action: added,
      subject: { type: 'audit', id: plan.auditId },
      details: { planId: plan.planId(), documentId: first },
      correlationId: 'corr-0001',
    });
  });

  it('completes the log, once, when the same request comes again', async () => {
    const plan = await setup();
    const documentId = newId();
    const { activityLog } = plan.audits;
    plan.audits.activityLog = { record: () => Promise.reject(new Error('log down')) };
    await expect(plan.addSigned({ documentId })).rejects.toThrow('log down');
    plan.audits.activityLog = activityLog;

    await plan.addSigned({ documentId, actor: plan.head });
    await plan.addSigned({ documentId });

    expect(plan.entries(added)).toMatchObject([{ id: documentId, recordedBy: plan.lead.userId }]);
    expect((await plan.read()).approval?.documents).toHaveLength(2);
  });
});

describe('what is refused, without keeping the file', () => {
  type Plan = Awaited<ReturnType<typeof setup>>;
  const refusal = async (plan: Plan, overrides: Parameters<Plan['addSigned']>[0] = {}) => {
    const before = [plan.kept(), plan.files.size];
    const result = await plan.addSigned(overrides);
    expect([plan.kept(), plan.files.size]).toEqual(before);
    return result.ok ? 'ok' : result.error;
  };

  it('is what is not a PDF, or is too large (CA9)', async () => {
    const plan = await setup();
    const word = Uint8Array.of(0x50, 0x4b, 3, 4);
    const large = new Uint8Array(20 * 1024 * 1024 + 1);
    large.set(signedPdf);

    for (const bytes of [word, new Uint8Array(), new TextEncoder().encode(' %PDF-1.7')]) {
      expect(await refusal(plan, { bytes })).toBe('not_a_pdf');
    }
    expect(await refusal(plan, { bytes: large })).toBe('too_large');
  });

  it('is a plan not approved yet, or already annulled', async () => {
    const draft = await plantPlanToApprove();
    expect(await refusal(draft)).toBe('plan_not_approved');

    const plan = await setup();
    const annulledId = plan.planId();
    await plan.startVersion();
    expect(await refusal(plan, { planId: annulledId })).toBe('plan_annulled');
  });

  it('is who may not write the plan, and a plan that is not of this audit', async () => {
    const plan = await setup();

    for (const actor of [plan.companion, plan.assistant]) {
      expect(await refusal(plan, { actor })).toBe('forbidden');
    }
    const colleague = plantAuditor(plan.audits, { entityId: plan.entityId });
    for (const actor of [colleague, plantHead(plan.audits)]) {
      expect(await refusal(plan, { actor })).toBe('not_found');
    }
    expect(await refusal(plan, { auditId: newId() })).toBe('not_found');
    expect(await refusal(plan, { planId: newId() })).toBe('not_found');
  });
});
