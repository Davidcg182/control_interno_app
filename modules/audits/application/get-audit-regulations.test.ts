import { describe, expect, it } from 'vitest';
import { emptyAuditPlan } from '../domain/audit-plan.ts';
import { addAuditParticipant } from './add-audit-participant.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import { getAuditRegulations } from './get-audit-regulations.ts';
import { saveAuditPlan } from './save-audit-plan.ts';
import { plantPlanToApprove } from './testing/plan-approval-fixture.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('getAuditRegulations', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const { entityId } = ana;
    const luis = plantAuditor(audits, { entityId });
    const aux = plantAssistant(audits, { entityId });
    const head = plantHead(audits, { entityId });
    const auditId = await plantAudit(audits, { head, lead: ana });
    for (const { userId } of [luis, aux]) {
      await addAuditParticipant(audits, { actor: ana, auditId, userId });
    }
    const add = (actor: typeof ana, code: string) =>
      changeAuditRegulations(audits, { actor, auditId, add: [code], remove: [] });
    return { audits, ana, luis, aux, head, auditId, add };
  };

  it('shows the chosen norms and the ones available today', async () => {
    const { audits, ana, auditId, add } = await setup();
    await add(ana, 'LEY-87-1993');

    expect(await getAuditRegulations(audits, { actor: ana, auditId })).toEqual({
      ok: true,
      value: {
        selected: [
          { code: 'LEY-87-1993', title: 'Ley 87 de 1993', canRemove: true, usedInCriteria: [] },
        ],
        available: [
          { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' },
          { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
          { code: 'LEY-87-1993', title: 'Ley 87 de 1993' },
        ],
        canEdit: true,
        planApproved: false,
      },
    });
  });

  it('offers no change while the plan is approved, and says why (F1-08, CA5)', async () => {
    const { audits, auditId, head, approve } = await plantPlanToApprove();
    await approve();

    expect(await getAuditRegulations(audits, { actor: head, auditId })).toMatchObject({
      value: { canEdit: false, planApproved: true, selected: [{ canRemove: false }] },
    });
  });

  it('shows an empty choice for an audit that has none yet', async () => {
    const { audits, ana, auditId } = await setup();

    const result = await getAuditRegulations(audits, { actor: ana, auditId });

    expect(result.ok && result.value.selected).toEqual([]);
  });

  it('tells each reader whether they edit and which norms they can remove (CA3, CA4, CA8)', async () => {
    const { audits, ana, luis, aux, head, auditId, add } = await setup();
    await add(ana, 'LEY-87-1993');
    await add(luis, 'LEY-1474-2011');
    const seenBy = async (actor: typeof ana) => {
      const seen = await getAuditRegulations(audits, { actor, auditId });
      if (!seen.ok) throw new Error(seen.error);
      const { canEdit, selected } = seen.value;
      return { canEdit, removable: selected.filter((r) => r.canRemove).map((r) => r.code) };
    };

    expect(await seenBy(head)).toEqual({
      canEdit: true,
      removable: ['LEY-1474-2011', 'LEY-87-1993'],
    });
    expect(await seenBy(ana)).toEqual({ canEdit: true, removable: ['LEY-87-1993'] });
    expect(await seenBy(luis)).toEqual({ canEdit: true, removable: ['LEY-1474-2011'] });
    expect(await seenBy(aux)).toEqual({ canEdit: false, removable: [] });
  });

  it('offers no removal to an author who no longer edits the audit', async () => {
    const { audits, ana, auditId, add } = await setup();
    await add(ana, 'LEY-87-1993');
    const actor = { ...ana, capabilities: ['audits:access', 'audits:audit:read'] };

    const seen = await getAuditRegulations(audits, { actor, auditId });

    expect(seen).toMatchObject({
      ok: true,
      value: { canEdit: false, selected: [{ canRemove: false }] },
    });
  });

  it('keeps a chosen norm that was retired, without a title (CA7)', async () => {
    const { audits, ana, auditId, add } = await setup();
    await add(ana, 'LEY-87-1993');
    audits.regulationsStore.retired.add('LEY-87-1993');

    const seen = await getAuditRegulations(audits, { actor: ana, auditId });

    expect(seen.ok && seen.value.selected).toEqual([
      { code: 'LEY-87-1993', title: null, canRemove: true, usedInCriteria: [] },
    ]);
    expect(seen.ok && seen.value.available.map((r) => r.code)).not.toContain('LEY-87-1993');
  });

  it('says in which criteria of the plan each norm is used (CA6)', async () => {
    const { audits, ana, auditId, add } = await setup();
    await add(ana, 'LEY-87-1993');
    await add(ana, 'LEY-1474-2011');
    const regulationCode = 'LEY-87-1993';
    await saveAuditPlan(audits, {
      actor: ana,
      auditId,
      revision: 0,
      content: {
        ...emptyAuditPlan,
        criteria: [
          { regulationCode, text: 'Artículo 2' },
          { regulationCode: null, text: 'Manual interno' },
          { regulationCode, text: 'Artículo 4' },
        ],
      },
    });

    const seen = await getAuditRegulations(audits, { actor: ana, auditId });

    expect(seen.ok && seen.value.selected).toMatchObject([
      { code: 'LEY-1474-2011', canRemove: true, usedInCriteria: [] },
      { code: 'LEY-87-1993', canRemove: true, usedInCriteria: [1, 3] },
    ]);
  });

  it('forbids an actor without audits:audit:read, and hides the audit from a non-participant', async () => {
    const { audits, ana, auditId } = await setup();
    const other = plantAuditor(audits, { entityId: ana.entityId });

    expect(
      await getAuditRegulations(audits, {
        actor: { ...ana, capabilities: ['audits:access'] },
        auditId,
      }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(await getAuditRegulations(audits, { actor: other, auditId })).toEqual({
      ok: false,
      error: 'not_found',
    });
  });
});
