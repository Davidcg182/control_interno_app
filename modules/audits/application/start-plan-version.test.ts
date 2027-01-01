import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { completePlan } from '../domain/testing/complete-plan.ts';
import { getAudit } from './get-audit.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import { changeReason, plantPlanToApprove } from './testing/plan-approval-fixture.ts';

const started = 'audits:plan:version_started';

async function setup() {
  const plan = await plantPlanToApprove();
  await plan.approve();
  return { ...plan, approvedId: plan.planId() };
}

describe('a new version of an approved plan (CA10)', () => {
  it('copies what it said, opens its step again and keeps the annulled one', async () => {
    const plan = await setup();
    const { lead, head, auditId, audits, approvedId } = plan;
    const planId = newId();

    expect((await plan.startVersion({ planId, actor: head, reason: ` ${changeReason} ` })).ok).toBe(
      true,
    );

    expect(await plan.read()).toMatchObject({
      planId,
      version: 2,
      revision: 1,
      content: completePlan,
      canEdit: true,
      approval: null,
      previousVersions: [
        {
          planId: approvedId,
          version: 1,
          annulment: { reason: changeReason, at: new Date('2026-12-12T15:00:00Z') },
          documents: [{ kind: 'approved' }],
        },
      ],
    });
    const audit = await getAudit(audits, { actor: lead, auditId });
    expect(audit.ok && audit.value.steps.slice(0, 2).map((s) => s.status)).toEqual([
      'available',
      'locked',
    ]);
    expect(plan.entries(started)).toEqual([
      {
        id: planId,
        entityId: plan.entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: started,
        subject: { type: 'audit', id: auditId },
        details: { planId, previousPlanId: approvedId },
      },
    ]);
  });

  it('is written and approved like the first one', async () => {
    const plan = await setup();
    await plan.startVersion();

    expect((await plan.save(1, { scope: 'Vigencia 2027' })).ok).toBe(true);
    expect((await plan.changeNorms(plan.head, ['DEC-1083-2015'])).ok).toBe(true);
    expect((await plan.approve({ revision: 2 })).ok).toBe(true);

    const read = await plan.read();
    expect(read).toMatchObject({ version: 2, content: { scope: 'Vigencia 2027' } });
    expect(read.approval?.documents).toHaveLength(1);
    expect(plan.audits.store.plans.map((p) => p.content.scope)).toEqual([
      'Vigencia 2026',
      'Vigencia 2027',
    ]);
  });

  it('completes the log, once, when the same request comes again', async () => {
    const plan = await setup();
    const planId = newId();
    const { activityLog } = plan.audits;
    plan.audits.activityLog = { record: () => Promise.reject(new Error('log down')) };
    await expect(plan.startVersion({ planId })).rejects.toThrow('log down');
    plan.audits.activityLog = activityLog;

    await plan.startVersion({ planId, actor: plan.head });
    await plan.startVersion({ planId });

    expect(plan.entries(started)).toMatchObject([{ id: planId, recordedBy: plan.lead.userId }]);
    expect(plan.audits.store.plans).toHaveLength(2);
  });
});

describe('what is refused', () => {
  type Plan = Awaited<ReturnType<typeof setup>>;
  const refusal = async (plan: Plan, overrides: Parameters<Plan['startVersion']>[0] = {}) => {
    const before = plan.kept();
    const result = await plan.startVersion(overrides);
    expect(plan.kept()).toEqual(before);
    return result.ok ? 'ok' : result.error;
  };

  it('is a change without a reason, or of a plan not approved', async () => {
    const plan = await setup();

    expect(await refusal(plan, { reason: 'Porque sí' })).toBe('reason_required');
    await plan.startVersion();
    expect(await refusal(plan)).toBe('plan_not_approved');
  });

  it('is who may not write the plan', async () => {
    const plan = await setup();

    for (const actor of [plan.companion, plan.assistant]) {
      expect(await refusal(plan, { actor })).toBe('forbidden');
    }
    const colleague = plantAuditor(plan.audits, { entityId: plan.entityId });
    for (const actor of [colleague, plantHead(plan.audits)]) {
      expect(await refusal(plan, { actor })).toBe('not_found');
    }
    expect(await refusal(plan, { auditId: newId() })).toBe('not_found');
  });
});
