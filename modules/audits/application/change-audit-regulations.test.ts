import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { emptyAuditPlan } from '../domain/audit-plan.ts';
import { addAuditParticipant } from './add-audit-participant.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import { saveAuditPlan } from './save-audit-plan.ts';
import { plantPlanToApprove } from './testing/plan-approval-fixture.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

const law87 = 'LEY-87-1993';
const law1474 = 'LEY-1474-2011';
const decree1083 = 'DEC-1083-2015';

describe('changeAuditRegulations', () => {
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
    audits.store.activityEntries.length = 0;

    const change = (actor: typeof ana, changes: { add?: string[]; remove?: string[] }) =>
      changeAuditRegulations(audits, { actor, auditId, add: [], remove: [], ...changes });
    const chosen = () => audits.audits.findSelection(entityId, auditId);
    // Norms chosen before anybody was recorded as their author.
    const plantUnattributed = (code: string) => {
      audits.store.selections.push({ entityId, auditId, regulations: [{ code, addedBy: null }] });
    };
    // Runs a change that must be refused, and checks that neither the choice nor the log moved.
    const refused = async (...args: Parameters<typeof change>) => {
      const before = [await chosen(), [...audits.store.activityEntries]];
      const result = await change(...args);
      expect([await chosen(), audits.store.activityEntries]).toEqual(before);
      return result;
    };
    return { audits, ana, luis, aux, head, auditId, change, refused, chosen, plantUnattributed };
  };

  it('adds norms with their author, sorted by code, and records one change', async () => {
    const { audits, ana, auditId, chosen } = await setup();

    const result = await changeAuditRegulations(audits, {
      actor: ana,
      auditId,
      add: [law87, decree1083],
      remove: [],
      correlationId: 'req-0123456789',
    });

    expect(result).toEqual({ ok: true, value: { changed: true } });
    expect(await chosen()).toEqual([
      { code: decree1083, addedBy: ana.userId },
      { code: law87, addedBy: ana.userId },
    ]);
    expect(audits.store.activityEntries).toEqual([
      {
        id: expect.any(String) as unknown,
        entityId: ana.entityId,
        recordedBy: ana.userId,
        origin: 'user',
        action: 'audits:audit:regulations_updated',
        subject: { type: 'audit', id: auditId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('lets the head add and remove any norm of an audit they take no part in (CA3)', async () => {
    const { ana, head, change, chosen } = await setup();
    await change(ana, { add: [law87] });

    const result = await change(head, { add: [decree1083], remove: [law87] });

    expect(result).toEqual({ ok: true, value: { changed: true } });
    expect(await chosen()).toEqual([{ code: decree1083, addedBy: head.userId }]);
  });

  it('lets an auditor remove a norm they added (CA4)', async () => {
    const { ana, luis, change, chosen } = await setup();
    await change(ana, { add: [law87] });
    await change(luis, { add: [law1474] });

    expect((await change(luis, { remove: [law1474] })).ok).toBe(true);
    expect(await chosen()).toEqual([{ code: law87, addedBy: ana.userId }]);
  });

  it('refuses the whole change when one of the removals is of somebody else (CA4)', async () => {
    const { ana, luis, change, refused } = await setup();
    await change(ana, { add: [law87] });
    await change(luis, { add: [law1474] });

    expect(await refused(luis, { add: [decree1083], remove: [law1474, law87] })).toEqual({
      ok: false,
      error: 'regulation_not_removable',
    });
  });

  it('leaves the removal of a norm without a known author to the head (CA11)', async () => {
    const { ana, head, change, refused, chosen, plantUnattributed } = await setup();
    plantUnattributed(law87);

    expect(await refused(ana, { add: [decree1083], remove: [law87] })).toEqual({
      ok: false,
      error: 'regulation_not_removable',
    });
    expect((await change(head, { add: [decree1083], remove: [law87] })).ok).toBe(true);
    expect(await chosen()).toEqual([{ code: decree1083, addedBy: head.userId }]);
  });

  const usedIn = (code: string) => ({
    ...emptyAuditPlan,
    criteria: [{ regulationCode: code, text: 'Artículo 2' }],
  });

  it('removes no norm used in a criterion, not even the head (CA6)', async () => {
    const { audits, ana, luis, head, auditId, change, refused, chosen } = await setup();
    await change(ana, { add: [law87, law1474] });
    const write = (revision: number, code: string) =>
      saveAuditPlan(audits, { actor: ana, auditId, revision, content: usedIn(code) });
    await write(0, law87);
    audits.store.activityEntries.length = 0;

    for (const actor of [ana, head]) {
      expect(await refused(actor, { add: [decree1083], remove: [law87] })).toEqual({
        ok: false,
        error: 'regulation_in_use',
      });
    }
    // Who could not remove it anyway is told so first.
    expect(await refused(luis, { remove: [law87] })).toEqual({
      ok: false,
      error: 'regulation_not_removable',
    });
    await write(1, law1474);
    expect((await change(ana, { remove: [law87] })).ok).toBe(true);
    expect((await chosen()).map((r) => r.code)).toEqual([law1474]);
  });

  it('changes none while the plan is approved, not even the head (F1-08, CA5)', async () => {
    const plan = await plantPlanToApprove();
    await plan.approve();

    for (const actor of [plan.head, plan.lead, plan.companion]) {
      for (const [add, remove] of [
        [[decree1083], []],
        [[], [law87]],
      ] as const) {
        expect(await plan.changeNorms(actor, [...add], [...remove])).toEqual({
          ok: false,
          error: 'plan_approved',
        });
      }
    }
    await plan.startVersion();
    expect((await plan.changeNorms(plan.companion, [decree1083])).ok).toBe(true);
  });

  it('never leaves an audit without norms once it has some (CA5)', async () => {
    const { head, change, refused } = await setup();
    await change(head, { add: [law87] });

    expect(await refused(head, { remove: [law87] })).toEqual({
      ok: false,
      error: 'regulations_required',
    });
  });

  it('keeps the author of a norm added again, and records nothing (CA6, CA10)', async () => {
    const { ana, luis, change, refused } = await setup();
    await change(ana, { add: [law87] });

    expect(await refused(luis, { add: [law87] })).toEqual({ ok: true, value: { changed: false } });
  });

  it('ignores the removal of a norm that is not chosen, also in an audit without any (CA6)', async () => {
    const { ana, refused } = await setup();

    expect(await refused(ana, { remove: [law87] })).toEqual({
      ok: true,
      value: { changed: false },
    });
  });

  it('rejects codes that are not national norms in force today, listing them (CA7)', async () => {
    const { audits, ana, refused } = await setup();

    expect(await refused(ana, { add: [law87, 'PR-EM-01', 'LEY-1-1900'] })).toEqual({
      ok: false,
      error: 'unknown_codes',
      codes: ['LEY-1-1900', 'PR-EM-01'],
    });
    expect(audits.regulationsStore.availableAsOf).toEqual(['2026-12-12']);
  });

  it('keeps a chosen norm that was retired, and saves other changes beside it (CA7)', async () => {
    const { audits, ana, change, chosen } = await setup();
    await change(ana, { add: [law87] });
    audits.regulationsStore.retired.add(law87);

    expect(await change(ana, { add: [law87, law1474] })).toEqual({
      ok: true,
      value: { changed: true },
    });
    expect((await chosen()).map((r) => r.code)).toEqual([law1474, law87]);
  });

  it('takes 50 norms and refuses the one after (limit counts the ones already chosen)', async () => {
    const { audits, ana, auditId, change, refused, chosen } = await setup();
    audits.store.selections.push({
      entityId: ana.entityId,
      auditId,
      regulations: Array.from({ length: 49 }, (_, i) => ({
        code: `LEY-${String(i + 1)}-2000`,
        addedBy: ana.userId,
      })),
    });
    await change(ana, { add: [law87] });
    expect(await chosen()).toHaveLength(50);

    expect(await refused(ana, { add: [law1474] })).toEqual({ ok: false, error: 'too_many_codes' });
  });

  it('forbids the assistant, and who reads every audit without editing them (CA8)', async () => {
    const { aux, head, refused } = await setup();
    const reader = {
      ...head,
      capabilities: head.capabilities.filter((c) => c !== 'audits:audit:update_all'),
    };
    // A role that edits audits in general, held by somebody who only assists in this one.
    const assisting = { ...aux, capabilities: [...aux.capabilities, 'audits:audit:update'] };

    for (const actor of [aux, reader, assisting]) {
      expect(await refused(actor, { add: [law87] })).toEqual({ ok: false, error: 'forbidden' });
    }
  });

  it('answers not_found for an audit that is not theirs, of another entity or missing (CA9)', async () => {
    const { audits, ana, refused } = await setup();
    const colleague = plantAuditor(audits, { entityId: ana.entityId });

    for (const actor of [colleague, plantAuditor(audits), plantHead(audits)]) {
      expect(await refused(actor, { add: [law87] })).toEqual({ ok: false, error: 'not_found' });
    }
    expect(
      await changeAuditRegulations(audits, {
        actor: ana,
        auditId: newId(),
        add: [law87],
        remove: [],
      }),
    ).toEqual({ ok: false, error: 'not_found' });
  });
});
