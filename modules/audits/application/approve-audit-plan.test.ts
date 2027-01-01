import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { getAuditPlanForm } from './get-audit-plan-form.ts';
import { getAudit } from './get-audit.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import { drawnSignature, plantPlanToApprove } from './testing/plan-approval-fixture.ts';

const approved = 'audits:plan:approved';

describe('approving the plan (CA1, CA3)', () => {
  it('keeps its PDF, what it was made with, and opens the next step', async () => {
    const plan = await plantPlanToApprove();
    const { audits, lead, entityId, auditId, files } = plan;
    const approvalId = newId();

    expect(await plan.approve({ approvalId, correlationId: 'corr-0001' })).toEqual({
      ok: true,
      value: undefined,
    });

    const audit = await getAudit(audits, { actor: lead, auditId });
    expect(audit.ok && audit.value.steps.slice(0, 3).map((s) => s.status)).toEqual([
      'completed',
      'available',
      'locked',
    ]);
    const [version] = audits.store.planVersions;
    const [document] = version?.documents ?? [];
    expect(version).toMatchObject({
      id: plan.planId(),
      approval: {
        id: approvalId,
        approvedBy: lead.userId,
        planRevision: 1,
        formVersionId: plan.formVersionId,
        regulationVersions: { 'LEY-87-1993': 'version-LEY-87-1993' },
      },
      documents: [{ kind: 'approved', signatures: [] }],
    });
    expect([...files.keys()]).toEqual([document?.objectKey]);
    expect(files.get(document?.objectKey ?? '')?.byteLength).toBe(document?.sizeBytes);
    expect(plan.entries(approved)).toEqual([
      {
        id: approvalId,
        entityId,
        recordedBy: lead.userId,
        origin: 'user',
        action: approved,
        subject: { type: 'audit', id: auditId },
        details: { planId: plan.planId(), documentId: document?.id },
        correlationId: 'corr-0001',
      },
    ]);
  });

  it('sends to the form the plan, the SI box, the day and the signatures (CA4)', async () => {
    const plan = await plantPlanToApprove();

    await plan.approve({
      signatures: { lead_auditor: drawnSignature, process_owner: drawnSignature },
    });

    expect(plan.audits.formsFake.store.rendered).toMatchObject([
      {
        output: 'pdf',
        values: {
          objective: 'Verificar el proceso',
          approvedMark: 'X',
          deliveryDay: '12',
          deliveryMonth: '12',
          deliveryYear: '2026',
        },
        signatures: {
          leadAuditorSignature: drawnSignature,
          processOwnerSignature: drawnSignature,
        },
      },
    ]);
    expect(plan.audits.store.planVersions[0]?.documents[0]?.signatures).toEqual([
      'lead_auditor',
      'process_owner',
    ]);
  });

  it('pins the version of the form, as a download does', async () => {
    const plan = await plantPlanToApprove();

    await plan.approve();

    expect(plan.audits.store.formVersions.map((v) => v.versionId)).toEqual([plan.formVersionId]);
  });

  it('keeps no version of a norm that was retired since it was chosen', async () => {
    const plan = await plantPlanToApprove();
    plan.audits.regulationsStore.retired.add('LEY-87-1993');

    await plan.approve();

    expect(plan.audits.store.planVersions[0]?.approval?.regulationVersions).toEqual({
      'LEY-87-1993': null,
    });
  });
});

describe('who approves it (CA1)', () => {
  it('is the head without taking part, and neither a companion nor an assistant', async () => {
    const plan = await plantPlanToApprove();
    const before = plan.kept();

    for (const actor of [plan.companion, plan.assistant]) {
      expect(await plan.approve({ actor })).toEqual({ ok: false, error: 'forbidden' });
    }
    expect(plan.kept()).toEqual(before);
    expect((await plan.approve({ actor: plan.head })).ok).toBe(true);
  });

  it('answers the same not_found to a colleague, another entity and an unknown audit', async () => {
    const plan = await plantPlanToApprove();
    const missing = { ok: false, error: 'not_found' };
    const colleague = plantAuditor(plan.audits, { entityId: plan.entityId });

    for (const actor of [colleague, plantHead(plan.audits)]) {
      expect(await plan.approve({ actor })).toEqual(missing);
    }
    expect(await plan.approve({ auditId: newId() })).toEqual(missing);
    expect(plan.files.size).toBe(0);
  });
});

describe('what is not approved', () => {
  type Plan = Awaited<ReturnType<typeof plantPlanToApprove>>;
  const refusal = async (plan: Plan, overrides: Parameters<Plan['approve']>[0] = {}) => {
    const before = plan.kept();
    const result = await plan.approve(overrides);
    expect(plan.kept()).toEqual(before);
    expect(plan.files.size).toBe(0);
    return result;
  };

  it('is a plan with empty boxes, naming them (CA2)', async () => {
    const plan = await plantPlanToApprove();
    await plan.save(1, { scope: '', openingPlace: '' });

    expect(await refusal(plan, { revision: 2 })).toEqual({
      ok: false,
      error: 'plan_incomplete',
      fields: ['scope', 'openingPlace'],
    });
    expect(plan.audits.formsFake.store.rendered).toEqual([]);
  });

  it('is one somebody changed since it was read (CA6)', async () => {
    const plan = await plantPlanToApprove();
    await plan.save(1, { scope: 'Vigencia 2027' });

    expect(await refusal(plan)).toEqual({ ok: false, error: 'plan_changed' });
  });

  it('is one in the provisional form (CA2)', async () => {
    const plan = await plantPlanToApprove({ official: false });

    expect(await refusal(plan)).toEqual({ ok: false, error: 'official_form_required' });
  });

  it('is a dot as a signature', async () => {
    const plan = await plantPlanToApprove();

    expect(await refusal(plan, { signatures: { process_owner: [[[10, 10]]] } })).toEqual({
      ok: false,
      error: 'signature_empty',
    });
  });

  it('is a signature the form has no box for (D18)', async () => {
    const plan = await plantPlanToApprove({ official: false });
    plan.plantVersion(['leadAuditorSignature']);

    expect(await refusal(plan, { signatures: { process_owner: drawnSignature } })).toEqual({
      ok: false,
      error: 'signature_not_in_form',
    });
    expect(
      await getAuditPlanForm(plan.audits, { actor: plan.lead, auditId: plan.auditId }),
    ).toMatchObject({ value: { signers: ['lead_auditor'] } });
    expect((await plan.approve({ signatures: { lead_auditor: drawnSignature } })).ok).toBe(true);
  });

  it.each(['busy', 'failed', 'pdf_unavailable'] as const)(
    'is one whose document does not come out: %s (D12)',
    async (failure) => {
      const plan = await plantPlanToApprove();
      plan.audits.formsFake.store.failure = failure;

      expect(await refusal(plan)).toEqual({ ok: false, error: failure });
    },
  );

  it('is one whose document cannot be kept', async () => {
    const plan = await plantPlanToApprove();
    const before = plan.kept();
    plan.audits.planDocumentsFake.failure = new Error('storage down');

    await expect(plan.approve()).rejects.toThrow('storage down');
    expect(plan.kept()).toEqual(before);
  });

  it('is one whose official form was annulled while it was being made', async () => {
    const plan = await plantPlanToApprove();
    const { forms } = plan.audits;
    plan.audits.forms = {
      describe: (request) => forms.describe(request),
      render: (request) => {
        plan.audits.formsFake.annulVersion(plan.formVersionId ?? '');
        return forms.render(request);
      },
    };

    expect(await refusal(plan)).toEqual({ ok: false, error: 'official_form_required' });
  });

  it.each([
    ['the plan', (plan: Plan) => plan.save(1, { scope: 'Otro' })],
    ['its norms', (plan: Plan) => plan.changeNorms(plan.head, ['DEC-1083-2015'])],
  ])('is one where %s changed while it was being made (CA6)', async (_what, change) => {
    const plan = await plantPlanToApprove();
    const { planDocuments } = plan.audits;
    plan.audits.planDocuments = {
      ...planDocuments,
      put: async (...args) => {
        await change(plan);
        return planDocuments.put(...args);
      },
    };

    expect(await plan.approve()).toEqual({ ok: false, error: 'plan_changed' });
    expect(plan.audits.store.planVersions).toEqual([]);
    expect(plan.entries(approved)).toEqual([]);
  });
});

describe('approving it twice (CA5, CA7)', () => {
  it('leaves the first approval, also when both were being made at once', async () => {
    const plan = await plantPlanToApprove();

    const results = await Promise.all([plan.approve(), plan.approve({ actor: plan.head })]);

    expect(results.map((r) => (r.ok ? 'ok' : r.error)).sort()).toEqual(['ok', 'plan_approved']);
    expect(plan.audits.store.planVersions).toHaveLength(1);
    expect(plan.entries(approved)).toHaveLength(1);
    expect(await plan.approve()).toEqual({ ok: false, error: 'plan_approved' });
  });

  it('completes the log, once and as of who approved, when the same request comes again', async () => {
    const plan = await plantPlanToApprove();
    const approvalId = newId();
    const { activityLog } = plan.audits;
    plan.audits.activityLog = { record: () => Promise.reject(new Error('log down')) };
    await expect(plan.approve({ approvalId })).rejects.toThrow('log down');
    plan.audits.activityLog = activityLog;

    for (const actor of [plan.head, plan.lead]) {
      expect((await plan.approve({ approvalId, actor })).ok).toBe(true);
    }

    expect(plan.entries(approved)).toMatchObject([
      { id: approvalId, recordedBy: plan.lead.userId },
    ]);
    expect(plan.files.size).toBe(1);
  });
});
