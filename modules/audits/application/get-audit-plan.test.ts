import { describe, expect, it } from 'vitest';
import { drawnSignature, plantPlanToApprove } from './testing/plan-approval-fixture.ts';

describe('what the screen of the plan says about its approval', () => {
  it('names what is missing, to everybody, and who can approve (CA2)', async () => {
    const plan = await plantPlanToApprove();
    expect(await plan.read()).toMatchObject({ missing: [], canManage: true, approval: null });

    await plan.save(1, { scope: '', agenda: [] });

    expect(await plan.read()).toMatchObject({ missing: ['scope', 'agenda'], canManage: true });
    expect(await plan.read(plan.assistant)).toMatchObject({
      missing: ['scope', 'agenda'],
      canManage: false,
    });
  });

  it('says who approved it, when and which signatures it has (CA4, CA5)', async () => {
    const plan = await plantPlanToApprove();
    const { audits, head } = plan;
    await plan.approve({ actor: head, signatures: { lead_auditor: drawnSignature } });

    const displayName = audits.store.members.find((m) => m.userId === head.userId)?.displayName;
    const at = new Date('2026-12-12T15:00:00Z');
    expect(await plan.read()).toMatchObject({
      canEdit: false,
      canManage: true,
      missing: [],
      approval: {
        displayName,
        at,
        pendingSignatures: ['process_owner'],
        documents: [{ kind: 'approved', displayName, at }],
      },
      previousVersions: [],
    });
    expect(await plan.read(plan.companion)).toMatchObject({ canEdit: false, canManage: false });
  });
});
