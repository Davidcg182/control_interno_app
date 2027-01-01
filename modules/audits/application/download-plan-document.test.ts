import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { AuditActor } from './actor.ts';
import { downloadPlanDocument } from './download-plan-document.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import { plantPlanToApprove, signedPdf } from './testing/plan-approval-fixture.ts';

const downloaded = 'audits:audit:plan_downloaded';

async function setup() {
  const plan = await plantPlanToApprove();
  await plan.approve();
  const signedId = newId();
  await plan.addSigned({ documentId: signedId });
  const approvedId = (await plan.read()).approval?.documents.at(-1)?.id ?? '';
  return {
    ...plan,
    signedId,
    approvedId,
    download: (documentId: string, actor: AuditActor = plan.lead, auditId = plan.auditId) =>
      downloadPlanDocument(plan.audits, { actor, auditId, documentId }),
  };
}

describe('downloading a document of the plan (CA8, CA12)', () => {
  it('gives the same bytes every time to whoever sees the audit, and leaves a trace', async () => {
    const plan = await setup();

    const first = await plan.download(plan.approvedId);
    const again = await plan.download(plan.approvedId, plan.assistant);

    expect(first.ok && again.ok && first.value).toEqual(again.ok && again.value);
    expect(await plan.download(plan.signedId, plan.head)).toEqual({ ok: true, value: signedPdf });
    // Made once, when it was approved.
    expect(plan.audits.formsFake.store.rendered).toHaveLength(1);
    expect(plan.entries(downloaded).map((e) => [e.recordedBy, e.details])).toEqual([
      [plan.lead.userId, { planId: plan.planId(), documentId: plan.approvedId }],
      [plan.assistant.userId, { planId: plan.planId(), documentId: plan.approvedId }],
      [plan.head.userId, { planId: plan.planId(), documentId: plan.signedId }],
    ]);
  });

  it('still gives those of an annulled version (CA10)', async () => {
    const plan = await setup();
    await plan.startVersion();

    expect((await plan.download(plan.approvedId)).ok).toBe(true);
    expect((await plan.download(plan.signedId)).ok).toBe(true);
  });

  it('answers the same not_found to who does not see the audit and to an unknown document', async () => {
    const plan = await setup();
    const missing = { ok: false, error: 'not_found' };
    const colleague = plantAuditor(plan.audits, { entityId: plan.entityId });

    for (const actor of [colleague, plantHead(plan.audits)]) {
      expect(await plan.download(plan.approvedId, actor)).toEqual(missing);
    }
    expect(await plan.download(newId())).toEqual(missing);
    expect(await plan.download(plan.approvedId, plan.lead, newId())).toEqual(missing);
    expect(
      await plan.download(plan.approvedId, { ...plan.lead, capabilities: ['audits:access'] }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(plan.entries(downloaded)).toEqual([]);
  });

  it('delivers nothing without a trace, nor a file that is not the one that was kept', async () => {
    const plan = await setup();
    const { activityLog } = plan.audits;
    plan.audits.activityLog = { record: () => Promise.reject(new Error('log down')) };
    await expect(plan.download(plan.approvedId)).rejects.toThrow('log down');
    plan.audits.activityLog = activityLog;

    for (const key of plan.files.keys()) plan.files.set(key, Uint8Array.of(1));
    await expect(plan.download(plan.approvedId)).rejects.toThrow();
    expect(plan.entries(downloaded)).toEqual([]);
  });
});
